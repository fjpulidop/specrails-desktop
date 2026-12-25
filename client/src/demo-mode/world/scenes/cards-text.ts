/**
 * What the Specs on the boards of more than one scene say. One that another scene tells in full is
 * read from it; the others are here, in each language: the problem, the outcome and the criteria.
 */
import type { SeedIntent } from '../spec-seeds'
import { intentSceneText } from './intent-text'
import { mcpSceneText } from './mcp-text'
import { projectsSceneText } from './projects-text'
import { railsSceneText } from './rails-text'

type Told = [problem: string, outcome: string, ...criteria: string[]]
interface OwnTexts { passkey: Told; installments: Told; cart: Told; firstSteps: Told; search: Told; byCustomer: Told; session: Told; currency: Told }
export type Card = keyof OwnTexts | 'export' | 'dates' | 'invoice' | 'message' | 'preferences' | 'payments' | 'again' | 'map'

const en: OwnTexts = {
  passkey: ['Customers forget their password and write to support to get back in.', 'Anyone can sign in with the fingerprint, face or PIN of their computer or phone, without a password.', 'On the account page a customer can add a passkey and remove it.', 'Signing in with a passkey opens the same account as the password.'],
  installments: ['Large orders stay in the cart because they have to be paid at once.', 'An order can be paid in three monthly payments, and the customer sees each amount before confirming.', 'The checkout offers three payments, with the date and the amount of each.', 'The three amounts add up to the total of the order, to the cent.'],
  cart: ['Whoever leaves the shop and comes back finds the cart empty.', 'The cart is still there on the next visit, with the same products and quantities.', 'Closing the browser and coming back keeps the products and their quantities.', 'A product that is no longer on sale leaves the cart, and the customer is told.'],
  firstSteps: ['New customers ask how to start: the answer is spread over several guides.', 'One page takes a new customer from signing up to their first order.', 'The page can be followed from top to bottom without opening another guide.', 'Each step shows a picture of the screen it talks about.'],
  search: ['To find a guide you have to know which section it is in.', 'Any guide can be found by writing a few words of it.', 'The search box is on every page of the help center.', 'Each result shows its title and the sentence where the words appear.'],
  byCustomer: ['Support knows the name of the customer, not the number of the order, and goes through the list by hand.', 'Writing part of a name or an email shows the orders of that customer.', 'The search box of the orders page also finds names and emails.', 'The filters that were on stay on while searching.'],
  session: ['Customers have to sign in again each time they come back, even on the same day.', 'Whoever signs in stays signed in for a week on that computer or phone.', 'Seven days after signing in, the shop asks for the password again.', 'Signing out closes the session at once.'],
  currency: ['Customers in other countries work out the price by themselves, and some leave.', 'Each customer sees the prices in the currency of their country.', 'The product, the cart and the order show the same currency.', 'The customer can change the currency, and the shop remembers it.'],
}
const OWN: Record<string, OwnTexts> = {
  en,
  es: {
    passkey: ['Los clientes olvidan la contraseña y escriben a soporte para poder volver a entrar.', 'Se puede entrar con la huella, la cara o el PIN del ordenador o del teléfono, sin contraseña.', 'En la página de la cuenta, el cliente puede añadir una llave de acceso y quitarla.', 'Entrar con una llave de acceso abre la misma cuenta que la contraseña.'],
    installments: ['Los pedidos grandes se quedan en el carrito porque hay que pagarlos de una vez.', 'Un pedido se puede pagar en tres mensualidades, y el cliente ve cada importe antes de confirmar.', 'Al pagar se ofrecen tres plazos, con la fecha y el importe de cada uno.', 'Los tres importes suman el total del pedido, al céntimo.'],
    cart: ['Quien sale de la tienda y vuelve encuentra el carrito vacío.', 'El carrito sigue ahí en la siguiente visita, con los mismos productos y cantidades.', 'Al cerrar el navegador y volver se conservan los productos y sus cantidades.', 'Un producto que ya no está a la venta sale del carrito, y se avisa al cliente.'],
    firstSteps: ['Los clientes nuevos preguntan cómo empezar: la respuesta está repartida en varias guías.', 'Una sola página lleva a un cliente nuevo desde el registro hasta su primer pedido.', 'La página se puede seguir de arriba abajo sin abrir otra guía.', 'Cada paso enseña una imagen de la pantalla de la que habla.'],
    search: ['Para encontrar una guía hay que saber en qué sección está.', 'Cualquier guía se encuentra escribiendo unas palabras de ella.', 'El buscador está en todas las páginas del centro de ayuda.', 'Cada resultado muestra su título y la frase donde aparecen las palabras.'],
    byCustomer: ['Soporte sabe el nombre del cliente, no el número del pedido, y recorre la lista a mano.', 'Al escribir parte de un nombre o de un correo aparecen los pedidos de ese cliente.', 'El buscador de la página de pedidos también encuentra nombres y correos.', 'Los filtros que estaban puestos siguen puestos al buscar.'],
    session: ['Los clientes tienen que iniciar sesión cada vez que vuelven, aunque sea el mismo día.', 'Quien inicia sesión sigue dentro una semana en ese ordenador o teléfono.', 'Siete días después de entrar, la tienda vuelve a pedir la contraseña.', 'Cerrar la sesión la cierra en el acto.'],
    currency: ['Los clientes de otros países calculan el precio por su cuenta, y algunos se van.', 'Cada cliente ve los precios en la moneda de su país.', 'El producto, el carrito y el pedido muestran la misma moneda.', 'El cliente puede cambiar de moneda, y la tienda lo recuerda.'],
  },
  fr: {
    passkey: ['Les clients oublient leur mot de passe et écrivent au support pour retrouver l’accès à leur compte.', 'On peut se connecter avec l’empreinte, le visage ou le code de son ordinateur ou de son téléphone, sans mot de passe.', 'Sur la page du compte, le client peut ajouter une clé d’accès et la supprimer.', 'La connexion avec une clé d’accès ouvre le même compte que le mot de passe.'],
    installments: ['Les grosses commandes restent dans le panier, car il faut les payer en une seule fois.', 'Une commande peut être payée en trois mensualités, et le client voit chaque montant avant de confirmer.', 'Au moment de payer, trois échéances sont proposées, avec la date et le montant de chacune.', 'La somme des trois montants est égale au total de la commande, au centime près.'],
    cart: ['Quand on quitte la boutique et qu’on y revient, le panier est vide.', 'Le panier est toujours là à la visite suivante, avec les mêmes produits et les mêmes quantités.', 'Après avoir fermé le navigateur, on retrouve les produits et leurs quantités.', 'Un produit qui n’est plus en vente est retiré du panier, et le client en est informé.'],
    firstSteps: ['Les nouveaux clients demandent par où commencer : la réponse est dispersée dans plusieurs guides.', 'Une seule page accompagne un nouveau client de l’inscription à sa première commande.', 'La page se suit du début à la fin sans ouvrir un autre guide.', 'Chaque étape montre une image de l’écran dont elle parle.'],
    search: ['Pour trouver un guide, il faut savoir dans quelle section il se trouve.', 'On trouve n’importe quel guide en tapant quelques mots de son texte.', 'Le champ de recherche est présent sur toutes les pages du centre d’aide.', 'Chaque résultat affiche son titre et la phrase où figurent les mots.'],
    byCustomer: ['Le support connaît le nom du client, pas le numéro de la commande, et parcourt la liste à la main.', 'Quelques lettres d’un nom ou d’une adresse e-mail suffisent pour voir les commandes de ce client.', 'Le champ de recherche de la page des commandes trouve aussi les noms et les adresses e-mail.', 'Les filtres déjà actifs le restent pendant la recherche.'],
    session: ['Les clients doivent se reconnecter à chaque visite, même le même jour.', 'Une fois connecté, on le reste une semaine sur cet ordinateur ou ce téléphone.', 'Sept jours après la connexion, la boutique redemande le mot de passe.', 'La déconnexion ferme la session immédiatement.'],
    currency: ['Les clients d’autres pays convertissent les prix eux-mêmes, et certains s’en vont.', 'Chaque client voit les prix dans la devise de son pays.', 'Le produit, le panier et la commande affichent la même devise.', 'Le client peut changer de devise, et la boutique s’en souvient.'],
  },
  de: {
    passkey: ['Kunden vergessen ihr Passwort und schreiben dem Support, um wieder in ihr Konto zu kommen.', 'Die Anmeldung klappt mit Fingerabdruck, Gesicht oder PIN des Computers oder Handys, ganz ohne Passwort.', 'Auf der Kontoseite lässt sich ein Passkey hinzufügen und wieder entfernen.', 'Die Anmeldung mit einem Passkey öffnet dasselbe Konto wie das Passwort.'],
    installments: ['Große Bestellungen bleiben im Warenkorb liegen, weil sie auf einmal bezahlt werden müssen.', 'Eine Bestellung lässt sich in drei Monatsraten bezahlen, und der Kunde sieht jeden Betrag, bevor er bestätigt.', 'An der Kasse werden drei Raten angeboten, jede mit Datum und Betrag.', 'Die drei Beträge ergeben zusammen auf den Cent genau die Bestellsumme.'],
    cart: ['Wer den Shop verlässt und zurückkommt, findet einen leeren Warenkorb vor.', 'Beim nächsten Besuch ist der Warenkorb noch da, mit denselben Produkten und Mengen.', 'Auch nach dem Schließen des Browsers bleiben Produkte und Mengen erhalten.', 'Ein Produkt, das nicht mehr verkauft wird, verschwindet aus dem Warenkorb, und der Kunde erfährt davon.'],
    firstSteps: ['Neue Kunden fragen, wie sie anfangen sollen: Die Antwort ist über mehrere Anleitungen verstreut.', 'Eine einzige Seite führt neue Kunden von der Registrierung bis zur ersten Bestellung.', 'Die Seite lässt sich von oben bis unten durchgehen, ohne eine andere Anleitung zu öffnen.', 'Jeder Schritt zeigt ein Bild der Ansicht, um die es geht.'],
    search: ['Um eine Anleitung zu finden, muss man wissen, in welchem Bereich sie steht.', 'Jede Anleitung lässt sich über ein paar Wörter aus ihrem Text finden.', 'Das Suchfeld steht auf jeder Seite des Hilfe-Centers.', 'Jeder Treffer zeigt seinen Titel und den Satz, in dem die Wörter vorkommen.'],
    byCustomer: ['Der Support kennt den Namen des Kunden, nicht die Bestellnummer, und geht die Liste von Hand durch.', 'Schon ein Teil des Namens oder der E-Mail-Adresse zeigt die Bestellungen dieses Kunden.', 'Das Suchfeld der Bestellseite findet auch Namen und E-Mail-Adressen.', 'Gesetzte Filter bleiben beim Suchen erhalten.'],
    session: ['Kunden müssen sich bei jedem Besuch neu anmelden, selbst am selben Tag.', 'Wer sich anmeldet, bleibt auf diesem Computer oder Handy eine Woche lang angemeldet.', 'Sieben Tage nach der Anmeldung fragt der Shop wieder nach dem Passwort.', 'Beim Abmelden endet die Sitzung sofort.'],
    currency: ['Kunden aus anderen Ländern rechnen die Preise selbst um, und manche gehen wieder.', 'Jeder Kunde sieht die Preise in der Währung seines Landes.', 'Produkt, Warenkorb und Bestellung zeigen dieselbe Währung.', 'Der Kunde kann die Währung wechseln, und der Shop merkt sie sich.'],
  },
  pt: {
    passkey: ['Os clientes esquecem-se da palavra-passe e escrevem ao apoio para voltar a entrar.', 'É possível iniciar sessão com a impressão digital, o rosto ou o PIN do computador ou do telemóvel, sem palavra-passe.', 'Na página da conta, o cliente pode adicionar uma chave de acesso e removê-la.', 'Iniciar sessão com uma chave de acesso abre a mesma conta que a palavra-passe.'],
    installments: ['As encomendas grandes ficam no carrinho porque têm de ser pagas de uma só vez.', 'Uma encomenda pode ser paga em três mensalidades, e o cliente vê cada valor antes de confirmar.', 'No pagamento são propostas três prestações, com a data e o valor de cada uma.', 'A soma dos três valores é igual ao total da encomenda, ao cêntimo.'],
    cart: ['Quem sai da loja e volta encontra o carrinho vazio.', 'O carrinho continua lá na visita seguinte, com os mesmos produtos e quantidades.', 'Depois de fechar o navegador, os produtos e as quantidades mantêm-se.', 'Um produto que já não se vende sai do carrinho, e o cliente é avisado.'],
    firstSteps: ['Os novos clientes perguntam por onde começar: a resposta está espalhada por vários guias.', 'Uma única página leva um novo cliente do registo à primeira encomenda.', 'A página pode ser seguida do princípio ao fim sem abrir outro guia.', 'Cada passo mostra uma imagem do ecrã de que fala.'],
    search: ['Para encontrar um guia é preciso saber em que secção está.', 'Qualquer guia se encontra escrevendo algumas palavras do seu texto.', 'A caixa de pesquisa está em todas as páginas do centro de ajuda.', 'Cada resultado mostra o título e a frase onde aparecem as palavras.'],
    byCustomer: ['O apoio sabe o nome do cliente, não o número da encomenda, e percorre a lista à mão.', 'Ao escrever parte de um nome ou de um e-mail aparecem as encomendas desse cliente.', 'A caixa de pesquisa da página de encomendas também encontra nomes e e-mails.', 'Os filtros que estavam ativos mantêm-se durante a pesquisa.'],
    session: ['Os clientes têm de iniciar sessão sempre que voltam, mesmo no próprio dia.', 'Quem inicia sessão continua dentro durante uma semana nesse computador ou telemóvel.', 'Sete dias depois de entrar, a loja volta a pedir a palavra-passe.', 'Terminar a sessão fecha-a de imediato.'],
    currency: ['Os clientes de outros países fazem as contas ao preço, e alguns desistem.', 'Cada cliente vê os preços na moeda do seu país.', 'O produto, o carrinho e a encomenda mostram a mesma moeda.', 'O cliente pode mudar de moeda, e a loja lembra-se dela.'],
  },
  it: {
    passkey: ['I clienti dimenticano la password e scrivono all’assistenza per poter rientrare.', 'Si può accedere con l’impronta, il volto o il PIN del computer o del telefono, senza password.', 'Nella pagina dell’account il cliente può aggiungere una passkey e rimuoverla.', 'L’accesso con una passkey apre lo stesso account della password.'],
    installments: ['Gli ordini più grandi restano nel carrello perché vanno pagati in una volta sola.', 'Un ordine si può pagare in tre rate mensili, e il cliente vede ogni importo prima di confermare.', 'Al pagamento vengono proposte tre rate, con la data e l’importo di ciascuna.', 'La somma dei tre importi corrisponde al totale dell’ordine, al centesimo.'],
    cart: ['Chi lascia il negozio e poi torna trova il carrello vuoto.', 'Alla visita successiva il carrello è ancora lì, con gli stessi prodotti e le stesse quantità.', 'Dopo aver chiuso il browser si ritrovano i prodotti e le loro quantità.', 'Un prodotto che non è più in vendita esce dal carrello, e il cliente viene avvisato.'],
    firstSteps: ['I nuovi clienti chiedono da dove cominciare: la risposta è sparsa in più guide.', 'Una sola pagina accompagna un nuovo cliente dalla registrazione al primo ordine.', 'La pagina si può seguire dall’inizio alla fine senza aprire un’altra guida.', 'Ogni passo mostra un’immagine della schermata di cui parla.'],
    search: ['Per trovare una guida bisogna sapere in quale sezione si trova.', 'Qualsiasi guida si trova scrivendo qualche parola del suo testo.', 'La casella di ricerca è in ogni pagina del centro assistenza.', 'Ogni risultato mostra il titolo e la frase in cui compaiono le parole.'],
    byCustomer: ['L’assistenza conosce il nome del cliente, non il numero dell’ordine, e scorre l’elenco a mano.', 'Scrivendo parte di un nome o di un’email compaiono gli ordini di quel cliente.', 'La casella di ricerca della pagina degli ordini trova anche nomi ed email.', 'I filtri già attivi restano attivi durante la ricerca.'],
    session: ['I clienti devono accedere di nuovo ogni volta che tornano, anche nello stesso giorno.', 'Chi accede resta collegato per una settimana su quel computer o telefono.', 'Sette giorni dopo l’accesso, il negozio chiede di nuovo la password.', 'Uscendo, la sessione si chiude subito.'],
    currency: ['I clienti di altri paesi convertono i prezzi da soli, e alcuni se ne vanno.', 'Ogni cliente vede i prezzi nella valuta del suo paese.', 'Il prodotto, il carrello e l’ordine mostrano la stessa valuta.', 'Il cliente può cambiare valuta, e il negozio se ne ricorda.'],
  },
  zh: {
    passkey: ['客户忘记密码后，只能联系客服才能重新登录。', '客户可以用电脑或手机的指纹、面容或 PIN 登录，不需要密码。', '在账户页面可以添加通行密钥，也可以删除。', '用通行密钥登录后，打开的是与密码登录相同的账户。'],
    installments: ['金额较大的订单常常留在购物车里，因为必须一次付清。', '订单可以分三个月付清，客户在确认前就能看到每期金额。', '结账时提供三期付款，并显示每期的日期和金额。', '三期金额相加，与订单总额分毫不差。'],
    cart: ['客户离开商店后再回来，购物车已经空了。', '下次访问时购物车还在，商品和数量都不变。', '关闭浏览器后再回来，商品和数量都会保留。', '已停售的商品会从购物车中移除，并告知客户。'],
    firstSteps: ['新客户会问该从哪里开始，而答案分散在好几篇指南里。', '一个页面就能带新客户从注册走到第一笔订单。', '从头到尾照着页面做即可，无需打开其他指南。', '每一步都配有对应界面的图片。'],
    search: ['要找到一篇指南，得先知道它在哪个栏目。', '输入指南中的几个词，就能找到它。', '帮助中心的每个页面都有搜索框。', '每条结果都显示标题和包含这些词的句子。'],
    byCustomer: ['客服知道客户的名字，却不知道订单号，只能在列表里一条条翻找。', '输入姓名或邮箱的一部分，就能看到这位客户的订单。', '订单页面的搜索框也能查找姓名和邮箱。', '搜索时，已启用的筛选条件保持不变。'],
    session: ['客户每次回来都要重新登录，哪怕是在同一天。', '登录一次后，在这台电脑或手机上一周内无需再次登录。', '登录七天后，商店会再次要求输入密码。', '退出登录后，会话立即结束。'],
    currency: ['其他国家的客户得自己换算价格，有些人就此离开。', '每位客户看到的价格都以本国货币显示。', '商品页、购物车和订单显示同一种货币。', '客户可以更换货币，商店会记住这个选择。'],
  },
  ja: {
    passkey: ['顧客がパスワードを忘れ、もう一度サインインするためにサポートへ連絡している。', 'パソコンやスマートフォンの指紋、顔、PIN を使って、パスワードなしでサインインできる。', 'アカウントページで、パスキーを追加したり削除したりできる。', 'パスキーでサインインすると、パスワードのときと同じアカウントが開く。'],
    installments: ['一括でしか支払えないため、高額の注文がカートに残ったままになっている。', '注文を 3 か月の分割で支払え、確定する前に各回の金額がわかる。', '支払い時に 3 回払いを選べ、各回の日付と金額が表示される。', '3 回分の金額の合計が、注文の合計とぴったり一致する。'],
    cart: ['店を離れて戻ってくると、カートが空になっている。', '次に訪れたときも、同じ商品と数量がカートに残っている。', 'ブラウザーを閉じてから戻っても、商品と数量が残っている。', '販売を終了した商品はカートから外れ、そのことが顧客に伝わる。'],
    firstSteps: ['新しい顧客から、何から始めればよいかを聞かれる。答えが複数のガイドに散らばっているためだ。', '1 つのページで、新しい顧客が登録から最初の注文まで進める。', 'ほかのガイドを開かなくても、ページを上から順にたどれば完了する。', '各手順に、説明している画面の画像がある。'],
    search: ['ガイドを見つけるには、どのセクションにあるかを知っている必要がある。', '本文の言葉をいくつか入力するだけで、どのガイドも見つかる。', '検索ボックスが、ヘルプセンターのすべてのページにある。', '各結果に、タイトルとその言葉を含む文が表示される。'],
    byCustomer: ['サポートに分かるのは顧客の名前だけで、注文番号は分からない。そのため一覧を手作業で探している。', '名前やメールアドレスの一部を入力すると、その顧客の注文が表示される。', '注文ページの検索ボックスで、名前とメールアドレスも探せる。', '検索しても、設定済みのフィルターはそのまま残る。'],
    session: ['同じ日のうちに戻ってきても、顧客は毎回ログインし直さなければならない。', '一度ログインすれば、そのコンピューターやスマートフォンでは 1 週間ログインしたままになる。', 'ログインから 7 日たつと、もう一度パスワードを求められる。', 'ログアウトすると、セッションはすぐに終了する。'],
    currency: ['ほかの国の顧客は価格を自分で換算していて、途中でやめてしまう人もいる。', 'どの顧客も、自分の国の通貨で価格を見られる。', '商品、カート、注文のすべてに同じ通貨が表示される。', '顧客は通貨を変更でき、その選択は次に訪れたときも保たれる。'],
  },
}

/** What the Spec of a card says, under the title its scene gives it. */
export function cardIntent(language: string, card: Card, title: string): SeedIntent {
  const own = OWN[language] ?? en
  if (card in own) {
    const [problem, outcome, ...criteria] = own[card as keyof OwnTexts]
    return { title, problem, outcome, criteria: criteria.map(text => ({ text })) }
  }
  if (card === 'export') return { ...intentSceneText(language).intent, title }
  const { problem, outcome, criteria } = card === 'map' ? projectsSceneText(language).intent : card === 'again' ? mcpSceneText(language).again : railsSceneText(language)[card as 'dates' | 'invoice' | 'message' | 'payments' | 'preferences']
  return { title, problem, outcome, criteria: criteria.map(text => ({ text })) }
}
