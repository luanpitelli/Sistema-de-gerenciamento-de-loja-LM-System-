import type { PoolConnection } from "mysql2/promise";
import { ApiError } from "@/lib/server/api-response";
import { query, withTransaction } from "@/lib/server/db";

export type PortalRole = "aluno" | "professor";

type Row = Record<string, unknown>;

const WEEKDAY_ORDER =
  "FIELD(a.dia_semana,'Segunda','Terça','Quarta','Quinta','Sexta','Sábado','Domingo')";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseRole(value: string | null): PortalRole {
  if (value === null || value === "") return "aluno";
  if (value === "aluno" || value === "professor") return value;
  throw new ApiError("O perfil deve ser 'aluno' ou 'professor'.", 400);
}

function parseId(value: string, notFound: string): number {
  if (!/^\d+$/.test(value)) throw new ApiError(notFound, 404);
  return Number(value);
}

function average(scores: number[]) {
  if (scores.length === 0) return null;
  return (
    Math.round((scores.reduce((total, s) => total + s, 0) / scores.length) * 10) /
    10
  );
}

const hhmm = (time: unknown) => String(time).slice(0, 5);

/* ------------------------------------------------------------------ */
/* Usuário de demonstração                                             */
/* Ainda não há login/sessão: o parâmetro `perfil` escolhe o primeiro  */
/* aluno/professor do banco (ou o e-mail em DEMO_ALUNO_EMAIL /          */
/* DEMO_PROFESSOR_EMAIL). Troque por sessão quando implementar auth.    */
/* ------------------------------------------------------------------ */

type StudentContext = {
  alunoId: number;
  turmaId: number;
  profile: ReturnType<typeof buildProfile>;
};
type TeacherContext = {
  professorId: number;
  profile: ReturnType<typeof buildProfile>;
};

function buildProfile(base: {
  id: string;
  name: string;
  email: string;
  role: PortalRole;
  relationship: string;
  schoolYear: number;
}) {
  return {
    ...base,
    institution: process.env.INSTITUTION_NAME ?? "Escola Horizonte",
  };
}

async function currentStudent(): Promise<StudentContext> {
  const email = process.env.DEMO_ALUNO_EMAIL ?? null;
  const [row] = await query<Row>(
    `SELECT a.id, a.turma_id, a.matricula, u.nome, u.email,
            t.nome AS turma, t.turno, t.ano_letivo
       FROM aluno a
       JOIN usuario u ON u.id = a.usuario_id
       JOIN turma t ON t.id = a.turma_id
      WHERE (? IS NULL OR u.email = ?)
      ORDER BY a.id LIMIT 1`,
    [email, email],
  );
  if (!row) throw new ApiError("Nenhum aluno encontrado no banco de dados.", 404);
  return {
    alunoId: Number(row.id),
    turmaId: Number(row.turma_id),
    profile: buildProfile({
      id: String(row.matricula),
      name: String(row.nome),
      email: String(row.email),
      role: "aluno",
      relationship: `${row.turma} · ${row.turno}`,
      schoolYear: Number(row.ano_letivo),
    }),
  };
}

async function currentTeacher(): Promise<TeacherContext> {
  const email = process.env.DEMO_PROFESSOR_EMAIL ?? null;
  const [row] = await query<Row>(
    `SELECT p.id, p.registro, u.nome, u.email
       FROM professor p
       JOIN usuario u ON u.id = p.usuario_id
      WHERE (? IS NULL OR u.email = ?)
      ORDER BY p.id LIMIT 1`,
    [email, email],
  );
  if (!row) throw new ApiError("Nenhum professor encontrado no banco de dados.", 404);
  const professorId = Number(row.id);

  const assignments = await query<Row>(
    `SELECT DISTINCT d.nome AS disciplina, t.nome AS turma, t.ano_letivo
       FROM turma_disciplina td
       JOIN disciplina d ON d.id = td.disciplina_id
       JOIN turma t ON t.id = td.turma_id
      WHERE td.professor_id = ?
      ORDER BY t.nome, d.nome`,
    [professorId],
  );
  const subjects = [...new Set(assignments.map((r) => String(r.disciplina)))];
  const classes = [...new Set(assignments.map((r) => String(r.turma)))];
  const schoolYear = assignments.length
    ? Math.max(...assignments.map((r) => Number(r.ano_letivo)))
    : new Date().getFullYear();

  return {
    professorId,
    profile: buildProfile({
      id: String(row.registro),
      name: String(row.nome),
      email: String(row.email),
      role: "professor",
      relationship: `${subjects.join(", ")} · ${classes.join(", ")}`,
      schoolYear,
    }),
  };
}

/* ------------------------------------------------------------------ */
/* Consultas                                                           */
/* ------------------------------------------------------------------ */

function toEvent(row: Row) {
  return {
    id: `event-${row.id}`,
    date: String(row.data),
    title: String(row.titulo),
    detail: row.turma ? String(row.turma) : "Todas as turmas",
    type: String(row.tipo),
    classId: row.turma_id === null ? undefined : String(row.turma_id),
  };
}

async function upcomingEvents(turmaIds: number[] | null, limit = 3) {
  const filter =
    turmaIds && turmaIds.length > 0
      ? "AND (e.turma_id IS NULL OR e.turma_id IN (?))"
      : "";
  const params: unknown[] = turmaIds && turmaIds.length > 0 ? [turmaIds] : [];
  const rows = await query<Row>(
    `SELECT e.id, e.turma_id, e.titulo, e.tipo, e.data, t.nome AS turma
       FROM evento_calendario e
       LEFT JOIN turma t ON t.id = e.turma_id
      WHERE e.data >= CURDATE() ${filter}
      ORDER BY e.data, e.id
      LIMIT ${Number(limit)}`,
    params,
  );
  return rows.map(toEvent);
}

export async function getProfile(role: PortalRole) {
  return role === "aluno"
    ? (await currentStudent()).profile
    : (await currentTeacher()).profile;
}

export async function getDashboard(role: PortalRole) {
  if (role === "aluno") {
    const { alunoId, turmaId, profile } = await currentStudent();
    const [grades, absences, events] = await Promise.all([
      query<Row>("SELECT valor FROM nota WHERE aluno_id = ?", [alunoId]),
      query<Row>("SELECT COUNT(*) AS total FROM falta WHERE aluno_id = ?", [alunoId]),
      upcomingEvents([turmaId]),
    ]);
    return {
      profile,
      summary: {
        overallAverage: average(grades.map((r) => Number(r.valor))),
        recordedAbsences: Number(absences[0]?.total ?? 0),
        upcomingEvents: events.length,
      },
      upcomingEvents: events,
    };
  }

  const { professorId, profile } = await currentTeacher();
  const turmas = await query<Row>(
    "SELECT DISTINCT turma_id FROM turma_disciplina WHERE professor_id = ?",
    [professorId],
  );
  const turmaIds = turmas.map((r) => Number(r.turma_id));
  const [students, events] = await Promise.all([
    turmaIds.length
      ? query<Row>("SELECT COUNT(*) AS total FROM aluno WHERE turma_id IN (?)", [turmaIds])
      : Promise.resolve([{ total: 0 }]),
    upcomingEvents(turmaIds),
  ]);
  return {
    profile,
    summary: {
      classes: turmaIds.length,
      students: Number(students[0]?.total ?? 0),
      upcomingEvents: events.length,
    },
    upcomingEvents: events,
  };
}

export async function getGrades(role: PortalRole) {
  if (role === "professor") {
    throw new ApiError(
      "A consulta de notas está disponível para o perfil de aluno neste protótipo.",
      403,
    );
  }
  const { alunoId } = await currentStudent();
  const rows = await query<Row>(
    `SELECT d.nome AS disciplina, n.avaliacao, n.valor
       FROM nota n
       JOIN turma_disciplina td ON td.id = n.turma_disciplina_id
       JOIN disciplina d ON d.id = td.disciplina_id
      WHERE n.aluno_id = ?
      ORDER BY d.nome, n.id`,
    [alunoId],
  );
  const bySubject = new Map<string, { assessment: string; score: number }[]>();
  for (const r of rows) {
    const list = bySubject.get(String(r.disciplina)) ?? [];
    list.push({ assessment: String(r.avaliacao), score: Number(r.valor) });
    bySubject.set(String(r.disciplina), list);
  }
  return [...bySubject].map(([subject, assessments]) => ({
    subject,
    assessments,
    average: average(assessments.map((a) => a.score)),
  }));
}

export async function getAbsences(role: PortalRole) {
  if (role !== "aluno") {
    throw new ApiError(
      "A consulta de faltas está disponível para o perfil de aluno neste protótipo.",
      403,
    );
  }
  const { alunoId, profile } = await currentStudent();
  const rows = await query<Row>(
    `SELECT d.nome AS disciplina, f.data, a.dia_semana, a.hora_inicio
       FROM falta f
       JOIN aula a ON a.id = f.aula_id
       JOIN turma_disciplina td ON td.id = a.turma_disciplina_id
       JOIN disciplina d ON d.id = td.disciplina_id
      WHERE f.aluno_id = ?
      ORDER BY d.nome, f.data`,
    [alunoId],
  );
  const bySubject = new Map<string, Row[]>();
  for (const r of rows) {
    const list = bySubject.get(String(r.disciplina)) ?? [];
    list.push(r);
    bySubject.set(String(r.disciplina), list);
  }
  return [...bySubject].map(([subject, list]) => ({
    subject,
    absences: list.length,
    records: list.map((r) => ({
      studentId: profile.id,
      subject,
      date: String(r.data),
      lesson: `${r.dia_semana} ${hhmm(r.hora_inicio)}`,
    })),
  }));
}

export async function getClasses() {
  const [turmas, subjects, counts] = await Promise.all([
    query<Row>("SELECT id, nome FROM turma ORDER BY nome"),
    query<Row>(
      `SELECT td.turma_id, d.nome FROM turma_disciplina td
         JOIN disciplina d ON d.id = td.disciplina_id ORDER BY d.nome`,
    ),
    query<Row>("SELECT turma_id, COUNT(*) AS total FROM aluno GROUP BY turma_id"),
  ]);
  return turmas.map((t) => ({
    id: String(t.id),
    name: String(t.nome),
    subjects: subjects
      .filter((s) => s.turma_id === t.id)
      .map((s) => String(s.nome)),
    studentCount: Number(counts.find((c) => c.turma_id === t.id)?.total ?? 0),
  }));
}

async function assertClass(classId: string) {
  const id = parseId(classId, "Turma não encontrada.");
  const [row] = await query<Row>("SELECT id FROM turma WHERE id = ?", [id]);
  if (!row) throw new ApiError("Turma não encontrada.", 404);
  return id;
}

export async function getClassStudents(classId: string) {
  const turmaId = await assertClass(classId);
  const rows = await query<Row>(
    `SELECT a.matricula, u.nome FROM aluno a
       JOIN usuario u ON u.id = a.usuario_id
      WHERE a.turma_id = ? ORDER BY u.nome`,
    [turmaId],
  );
  return rows.map((r) => ({
    id: String(r.matricula),
    name: String(r.nome),
    classId,
  }));
}

/** Aulas (horários) de uma turma — o `lesson` da frequência é o `id` daqui. */
export async function getClassLessons(classId: string) {
  const turmaId = await assertClass(classId);
  const rows = await query<Row>(
    `SELECT a.id, d.nome AS disciplina, a.dia_semana, a.hora_inicio, a.hora_fim
       FROM aula a
       JOIN turma_disciplina td ON td.id = a.turma_disciplina_id
       JOIN disciplina d ON d.id = td.disciplina_id
      WHERE td.turma_id = ?
      ORDER BY ${WEEKDAY_ORDER}, a.hora_inicio`,
    [turmaId],
  );
  return rows.map((r) => ({
    id: String(r.id),
    subject: String(r.disciplina),
    weekday: String(r.dia_semana),
    time: `${hhmm(r.hora_inicio)}–${hhmm(r.hora_fim)}`,
  }));
}

async function findAssignment(turmaId: number, subject: string) {
  const [row] = await query<Row>(
    `SELECT td.id FROM turma_disciplina td
       JOIN disciplina d ON d.id = td.disciplina_id
      WHERE td.turma_id = ? AND d.nome = ?`,
    [turmaId, subject],
  );
  return row ? Number(row.id) : null;
}

async function classStudentIds(connection: PoolConnection, turmaId: number) {
  const [rows] = await connection.query(
    "SELECT id, matricula FROM aluno WHERE turma_id = ?",
    [turmaId],
  );
  return new Map((rows as Row[]).map((r) => [String(r.matricula), Number(r.id)]));
}

export async function saveGrades(classId: string, value: unknown) {
  const turmaId = await assertClass(classId);
  if (
    !isRecord(value) ||
    typeof value.subject !== "string" ||
    typeof value.assessment !== "string" ||
    value.assessment.trim() === "" ||
    !Array.isArray(value.grades)
  ) {
    throw new ApiError("Informe uma disciplina, uma avaliação e a lista de notas.", 400);
  }
  const subject = value.subject;
  const assessment = value.assessment.trim();
  if (assessment.length > 100) {
    throw new ApiError("O nome da avaliação deve ter no máximo 100 caracteres.", 400);
  }
  const turmaDisciplinaId = await findAssignment(turmaId, subject);
  if (turmaDisciplinaId === null) {
    throw new ApiError("Informe uma disciplina, uma avaliação e a lista de notas.", 400);
  }

  const updates: { studentId: string; subject: string; assessment: string; score: number }[] = [];
  const seen = new Set<string>();
  for (const item of value.grades) {
    if (
      !isRecord(item) ||
      typeof item.studentId !== "string" ||
      typeof item.score !== "number" ||
      !Number.isFinite(item.score) ||
      item.score < 0 ||
      item.score > 10
    ) {
      throw new ApiError("Cada nota deve ter uma matrícula e um valor numérico entre 0 e 10.", 400);
    }
    if (seen.has(item.studentId)) {
      throw new ApiError("Não envie mais de uma nota para o mesmo aluno nesta avaliação.", 400);
    }
    seen.add(item.studentId);
    updates.push({ studentId: item.studentId, subject, assessment, score: item.score });
  }
  if (updates.length === 0) throw new ApiError("Informe pelo menos uma nota.", 400);

  await withTransaction(async (connection) => {
    const students = await classStudentIds(connection, turmaId);
    for (const u of updates) {
      if (!students.has(u.studentId)) {
        throw new ApiError("A lista contém um aluno que não pertence a esta turma.", 400);
      }
    }
    for (const u of updates) {
      const alunoId = students.get(u.studentId)!;
      const [existing] = await connection.query(
        `SELECT id FROM nota
          WHERE aluno_id = ? AND turma_disciplina_id = ? AND avaliacao = ? LIMIT 1`,
        [alunoId, turmaDisciplinaId, assessment],
      );
      const current = (existing as Row[])[0];
      if (current) {
        await connection.query("UPDATE nota SET valor = ? WHERE id = ?", [u.score, current.id]);
      } else {
        await connection.query(
          `INSERT INTO nota (aluno_id, turma_disciplina_id, avaliacao, valor)
           VALUES (?, ?, ?, ?)`,
          [alunoId, turmaDisciplinaId, assessment, u.score],
        );
      }
    }
  });

  return { classId, subject, assessment, updatedCount: updates.length, grades: updates };
}

export async function saveAttendance(classId: string, value: unknown) {
  const turmaId = await assertClass(classId);
  if (
    !isRecord(value) ||
    typeof value.subject !== "string" ||
    typeof value.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value.date) ||
    typeof value.lesson !== "string" ||
    !/^\d+$/.test(value.lesson.trim()) ||
    !Array.isArray(value.absentStudentIds) ||
    !value.absentStudentIds.every((id): id is string => typeof id === "string")
  ) {
    throw new ApiError(
      "Informe disciplina, data válida, id da aula (GET /api/turmas/{id}/aulas) e uma lista de matrículas ausentes.",
      400,
    );
  }
  const parsedDate = new Date(`${value.date}T00:00:00.000Z`);
  if (Number.isNaN(parsedDate.getTime()) || parsedDate.toISOString().slice(0, 10) !== value.date) {
    throw new ApiError("Informe uma data válida.", 400);
  }
  const absent = value.absentStudentIds as string[];
  if (new Set(absent).size !== absent.length) {
    throw new ApiError("A lista de ausências não pode repetir matrículas.", 400);
  }

  const subject = value.subject;
  const date = value.date;
  const lessonId = Number(value.lesson.trim());
  const turmaDisciplinaId = await findAssignment(turmaId, subject);
  const [aula] = await query<Row>(
    "SELECT id FROM aula WHERE id = ? AND turma_disciplina_id = ?",
    [lessonId, turmaDisciplinaId],
  );
  if (turmaDisciplinaId === null || !aula) {
    throw new ApiError("A aula informada não pertence a esta turma e disciplina.", 400);
  }

  await withTransaction(async (connection) => {
    const students = await classStudentIds(connection, turmaId);
    if (absent.some((matricula) => !students.has(matricula))) {
      throw new ApiError("A lista contém um aluno que não pertence a esta turma.", 400);
    }
    await connection.query(
      "DELETE FROM falta WHERE aula_id = ? AND data = ? AND aluno_id IN (?)",
      [lessonId, date, [...students.values()]],
    );
    for (const matricula of absent) {
      await connection.query(
        "INSERT INTO falta (aluno_id, aula_id, data) VALUES (?, ?, ?)",
        [students.get(matricula)!, lessonId, date],
      );
    }
  });

  return { classId, subject, date, lesson: String(lessonId), absentCount: absent.length };
}

export async function getTimetable(role: PortalRole) {
  const base = `SELECT a.dia_semana, a.hora_inicio, a.hora_fim,
                       d.nome AS disciplina, t.nome AS turma, up.nome AS professor
                  FROM aula a
                  JOIN turma_disciplina td ON td.id = a.turma_disciplina_id
                  JOIN disciplina d ON d.id = td.disciplina_id
                  JOIN turma t ON t.id = td.turma_id
                  JOIN professor p ON p.id = td.professor_id
                  JOIN usuario up ON up.id = p.usuario_id`;
  const order = `ORDER BY ${WEEKDAY_ORDER}, a.hora_inicio`;

  let rows: Row[];
  let className: string;
  if (role === "aluno") {
    const { turmaId } = await currentStudent();
    rows = await query<Row>(`${base} WHERE td.turma_id = ? ${order}`, [turmaId]);
    className = rows[0] ? String(rows[0].turma) : "";
  } else {
    const { professorId } = await currentTeacher();
    rows = await query<Row>(`${base} WHERE td.professor_id = ? ${order}`, [professorId]);
    className = "Turmas atribuídas";
  }
  return {
    role,
    class: className,
    entries: rows.map((r) => ({
      time: `${hhmm(r.hora_inicio)}–${hhmm(r.hora_fim)}`,
      weekday: String(r.dia_semana),
      subject: String(r.disciplina),
      teacher: String(r.professor),
      className: String(r.turma),
    })),
  };
}

export async function getCalendarEvents(searchParams: URLSearchParams) {
  const type = searchParams.get("tipo");
  const classParam = searchParams.get("turmaId");
  const where: string[] = [];
  const params: unknown[] = [];
  if (type) {
    where.push("e.tipo = ?");
    params.push(type);
  }
  if (classParam) {
    where.push("(e.turma_id IS NULL OR e.turma_id = ?)");
    params.push(parseId(classParam, "Turma não encontrada."));
  }
  const rows = await query<Row>(
    `SELECT e.id, e.turma_id, e.titulo, e.tipo, e.data, t.nome AS turma
       FROM evento_calendario e
       LEFT JOIN turma t ON t.id = e.turma_id
      ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
      ORDER BY e.data, e.id`,
    params,
  );
  return rows.map(toEvent);
}
