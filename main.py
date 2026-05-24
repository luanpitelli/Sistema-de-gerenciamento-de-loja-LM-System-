# Classe Produto
class Produto:
    def __init__(self, nome, preco, quantidade):
        self.nome = nome
        self.preco = preco
        self.quantidade = quantidade

    def mostrar_produto(self):
        print(f"Produto: {self.nome}")
        print(f"Preço: R${self.preco}")
        print(f"Quantidade: {self.quantidade}")


# Classe Cliente
class Cliente:
    def __init__(self, nome, telefone):
        self.nome = nome
        self.telefone = telefone

    def mostrar_cliente(self):
        print(f"Cliente: {self.nome}")
        print(f"Telefone: {self.telefone}")


# Classe Venda
class Venda:
    def __init__(self, produto, cliente, quantidade):
        self.produto = produto
        self.cliente = cliente
        self.quantidade = quantidade
        self.valor = produto.preco * quantidade

    def realizar_venda(self):
        if self.quantidade <= self.produto.quantidade:
            self.produto.quantidade -= self.quantidade

            print("\n===== VENDA REALIZADA =====")
            print(f"Cliente: {self.cliente.nome}")
            print(f"Produto: {self.produto.nome}")
            print(f"Quantidade: {self.quantidade}")
            print(f"Valor Total: R${self.valor}")

        else:
            print("Estoque insuficiente!")


# Classe Loja
class Loja:
    def __init__(self):
        self.produtos = []
        self.clientes = []

    def menu(self):
        while True:
            print("\n===== SISTEMA DE LOJA =====")
            print("1 - Cadastrar Produto")
            print("2 - Cadastrar Cliente")
            print("3 - Listar Produtos")
            print("4 - Realizar Venda")
            print("5 - Sair")

            opcao = input("Escolha uma opção: ")

            # CADASTRAR PRODUTO
            if opcao == "1":
                nome = input("Nome do produto: ")
                preco = float(input("Preço: "))
                quantidade = int(input("Quantidade: "))

                produto = Produto(nome, preco, quantidade)
                self.produtos.append(produto)

                print("Produto cadastrado com sucesso!")

            # CADASTRAR CLIENTE
            elif opcao == "2":
                nome = input("Nome do cliente: ")
                telefone = input("Telefone: ")

                cliente = Cliente(nome, telefone)
                self.clientes.append(cliente)

                print("Cliente cadastrado com sucesso!")

            # LISTAR PRODUTOS
            elif opcao == "3":
                print("\n===== PRODUTOS =====")

                for i, produto in enumerate(self.produtos):
                    print(f"\nID: {i}")
                    produto.mostrar_produto()

            # REALIZAR VENDA
            elif opcao == "4":

                if len(self.produtos) == 0:
                    print("Nenhum produto cadastrado!")
                    continue

                if len(self.clientes) == 0:
                    print("Nenhum cliente cadastrado!")
                    continue

                print("\n===== PRODUTOS =====")

                for i, produto in enumerate(self.produtos):
                    print(f"{i} - {produto.nome}")

                id_produto = int(input("Escolha o produto: "))

                print("\n===== CLIENTES =====")

                for i, cliente in enumerate(self.clientes):
                    print(f"{i} - {cliente.nome}")

                id_cliente = int(input("Escolha o cliente: "))

                quantidade = int(input("Quantidade: "))

                venda = Venda(
                    self.produtos[id_produto],
                    self.clientes[id_cliente],
                    quantidade
                )

                venda.realizar_venda()

            # SAIR
            elif opcao == "5":
                print("Sistema encerrado.")
                break

            else:
                print("Opção inválida!")


# Iniciar sistema
loja = Loja()
loja.menu()