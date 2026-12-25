/** The sample night, in the words of each language of the app: an online shop, a booking app and a website. */
export interface NightText {
  shop: string; booking: string; web: string
  /** Another computer of the same person. */
  laptop: string
  missions: { chain: string; dates: string; email: string; choose: string; week: string; cancel: string; remind: string; search: string; home: string }
  chain: string
  specs: Record<17 | 18 | 19 | 20 | 31 | 32 | 51 | 52 | 53 | 54 | 55, string>
  steps: { week: string; email: string; search: string }
  /** The ones that no other scene tells: the problem, the outcome and the criteria. */
  about: Record<17 | 18 | 19 | 20 | 32 | 55, [problem: string, outcome: string, ...criteria: string[]]>
  /** The criteria that the others have only here, after the ones of their scene. */
  more: Record<31 | 51 | 52 | 53 | 54, string[]>
  /** What the agent answers to anything written to it. */
  anything: string
  ask: string
  reply: string
  reason: string
}
const es: NightText = {
  shop: 'tienda-online', booking: 'app-reservas', web: 'web', laptop: 'Portátil de casa',
  missions: { chain: 'Avisos de pedidos', dates: 'Filtrar por fecha', email: 'Correo del pedido', choose: 'Elegir avisos', week: 'Huecos por semana', cancel: 'Cancelar por correo', remind: 'Recordar la cita', search: 'Buscador en las guías', home: 'Portada en inglés' },
  chain: 'Avisos de pedidos',
  specs: { 17: 'Ver los huecos libres por semana', 18: 'Elegir a la persona que atiende', 19: 'Cancelar una reserva desde el correo', 20: 'Recordar la cita el día antes', 31: 'Buscador en las guías', 32: 'Versión en inglés de la portada', 51: 'Elegir qué avisos recibir', 52: 'Correo con el estado del pedido', 53: 'Enviar el aviso cuando cambia un pedido', 54: 'Filtrar pedidos por fecha', 55: 'Guardar la dirección de envío' },
  steps: { week: 'Marcar los huecos ocupados', email: 'Escribir el correo de cada estado', search: 'Ordenar los resultados' },
  about: {
    17: ['Para ofrecer otro día, quien atiende el teléfono abre el calendario día por día.', 'El calendario enseña de un vistazo los huecos libres de toda la semana.', 'El calendario tiene una vista de semana, junto a la de día.', 'Cada día enseña sus huecos libres, y los ocupados se distinguen.', 'Dos flechas llevan a la semana anterior y a la siguiente.', 'Al pulsar un hueco libre se abre una reserva nueva con ese día y esa hora.', 'En el teléfono, los días van uno debajo de otro.'],
    18: ['Los clientes piden a alguien por su nombre, y hoy eso solo se apunta en una nota.', 'Al reservar, el cliente puede elegir quién le atiende.', 'La reserva enseña a quienes hacen ese servicio, con su nombre y su foto.', '«Cualquiera» es la primera opción y enseña los huecos de todos.', 'Con una persona elegida, solo se ven sus huecos libres.', 'La confirmación dice quién le va a atender.'],
    19: ['Para cancelar hay que llamar, y muchos simplemente no vienen.', 'El correo de confirmación tiene un botón que cancela la reserva.', 'El correo tiene un botón «Cancelar reserva».', 'Antes de cancelar, una página dice qué reserva es y pregunta.', 'Una vez cancelada, su hueco vuelve a estar libre.', 'El cliente recibe un correo que lo confirma.', 'Dos horas antes de la cita el botón deja de servir y dice a quién llamar.', 'Si se pulsa otra vez, dice que ya está cancelada.'],
    20: ['Hay clientes que olvidan la cita, y ese hueco se pierde.', 'Cada cliente recibe un recordatorio el día antes, con la hora y la dirección.', 'El recordatorio sale el día antes a las diez de la mañana.', 'Dice el día, la hora, el servicio y la dirección.', 'Lleva el botón que cancela la reserva.', 'Una reserva cancelada no envía recordatorio.', 'El negocio puede desactivarlo en sus ajustes.'],
    32: ['Quien no habla español se va de la portada sin saber qué hace la app.', 'La portada se puede leer en inglés.', 'Un menú en la cabecera cambia el idioma.', 'Quien llega con el navegador en inglés la ve en inglés desde la primera vez.', 'Están traducidos todos los textos, también los botones y las descripciones de las imágenes.', 'Los buscadores encuentran cada idioma en su propia dirección.'],
    55: ['Quien vuelve a comprar tiene que escribir su dirección cada vez.', 'La tienda recuerda la dirección y la propone en el siguiente pedido.', 'Al pagar, la última dirección ya está puesta.', 'En su cuenta, el cliente puede añadir, cambiar y borrar direcciones.', 'La dirección de un pedido ya hecho no cambia.'],
  },
  more: {
    31: ['Si no encuentra nada, propone las guías más leídas.'],
    51: ['Un cliente nuevo los tiene todos activados.', 'Cada correo tiene un enlace que abre esa sección.', 'La confirmación del pedido se envía siempre, y la sección lo dice.'],
    52: ['Cada estado tiene su propio asunto.', 'Un botón abre el pedido en la tienda.'],
    53: ['La página del pedido dice cuándo se envió cada aviso.'],
    54: ['«El mes pasado» y «Este año» están a un clic.', 'Si no hay pedidos en ese intervalo, la página lo dice y ofrece quitarlo.'],
  },
  anything: 'Esto es una demostración, así que mis respuestas están escritas de antemano. Lo demás es de verdad: cambia la hora, el orden o los límites, o lanza una ahora.',
  ask: 'Deja para esta noche lo que esté listo de los avisos, el filtro por fecha y lo de cancelar desde el correo.',
  reply: 'Están guardadas y se pueden construir sin ti. Te propongo este orden:',
  reason: 'La cadena primero, porque las otras no dependen de ella y es la más larga.',
}
const de: NightText = {
  shop: 'online-shop', booking: 'termin-app', web: 'website', laptop: 'Heim-Laptop',
  missions: { chain: 'Benachrichtigungen', dates: 'Nach Datum filtern', email: 'E-Mail zur Bestellung', choose: 'Benachrichtigungen wählen', week: 'Freie Zeiten je Woche', cancel: 'Per E-Mail absagen', remind: 'An Termin erinnern', search: 'Suche in Anleitungen', home: 'Startseite englisch' },
  chain: 'Bestellbenachrichtigungen',
  specs: { 17: 'Freie Zeiten nach Woche anzeigen', 18: 'Ansprechperson auswählen', 19: 'Einen Termin aus der E-Mail heraus absagen', 20: 'Am Tag vorher an den Termin erinnern', 31: 'Suche in den Anleitungen', 32: 'Englische Fassung der Startseite', 51: 'Benachrichtigungen selbst auswählen', 52: 'E-Mail mit dem Bestellstatus', 53: 'Benachrichtigung senden, wenn sich eine Bestellung ändert', 54: 'Bestellungen nach Datum filtern', 55: 'Lieferadresse speichern' },
  steps: { week: 'Belegte Zeiten markieren', email: 'Die E-Mail für jeden Status schreiben', search: 'Ergebnisse sortieren' },
  about: {
    17: ['Um einen anderen Tag anzubieten, muss man am Telefon den Kalender Tag für Tag durchgehen.', 'Der Kalender zeigt die freien Zeiten einer ganzen Woche auf einen Blick.', 'Der Kalender hat neben der Tagesansicht eine Wochenansicht.', 'Jeder Tag zeigt seine freien Zeiten, belegte sind deutlich zu unterscheiden.', 'Zwei Pfeile führen zur vorigen und zur nächsten Woche.', 'Ein Klick auf eine freie Zeit öffnet einen neuen Termin mit diesem Tag und dieser Uhrzeit.', 'Auf dem Handy stehen die Tage untereinander.'],
    18: ['Kunden fragen nach einer bestimmten Person, und das steht bisher nur in einer Notiz.', 'Beim Buchen kann der Kunde wählen, zu wem er geht.', 'Beim Buchen erscheinen alle, die diese Leistung anbieten, mit Name und Foto.', '„Egal wer“ steht an erster Stelle und zeigt die freien Zeiten von allen.', 'Ist eine Person gewählt, sind nur ihre freien Zeiten zu sehen.', 'In der Bestätigung steht, wer den Termin übernimmt.'],
    19: ['Absagen geht nur per Telefon, und viele kommen dann einfach nicht.', 'In der Bestätigungsmail gibt es einen Button, der den Termin absagt.', 'Die E-Mail enthält den Button „Termin absagen“.', 'Vor dem Absagen zeigt eine Seite, um welchen Termin es geht, und fragt nach.', 'Nach dem Absagen ist die Zeit wieder frei.', 'Der Kunde bekommt eine E-Mail, die es bestätigt.', 'Ab zwei Stunden vor dem Termin ist der Button deaktiviert, und daneben steht die Telefonnummer.', 'Beim zweiten Klick steht dort, dass der Termin schon abgesagt ist.'],
    20: ['Manche Kunden vergessen ihren Termin, und die Zeit ist verloren.', 'Jeder Kunde bekommt am Vortag eine Erinnerung mit Uhrzeit und Adresse.', 'Die Erinnerung wird am Vortag um zehn Uhr morgens verschickt.', 'Darin stehen Tag, Uhrzeit, Leistung und Adresse.', 'Sie enthält den Button zum Absagen.', 'Für abgesagte Termine wird keine Erinnerung verschickt.', 'Das Geschäft kann sie in den Einstellungen ausschalten.'],
    32: ['Wer kein Deutsch spricht, verlässt die Startseite, ohne zu wissen, was die App macht.', 'Die Startseite lässt sich auf Englisch lesen.', 'Ein Menü in der Kopfzeile wechselt die Sprache.', 'Wer mit einem englischen Browser kommt, sieht sie gleich beim ersten Mal auf Englisch.', 'Alle Texte sind übersetzt, auch Buttons und Bildbeschreibungen.', 'Suchmaschinen finden jede Sprache unter einer eigenen Adresse.'],
    55: ['Wer wieder bestellt, muss die Adresse jedes Mal neu eintippen.', 'Der Shop merkt sich die Adresse und schlägt sie bei der nächsten Bestellung vor.', 'An der Kasse ist die letzte Adresse schon eingetragen.', 'Im Konto lassen sich Adressen hinzufügen, ändern und löschen.', 'Die Adresse einer schon aufgegebenen Bestellung ändert sich nicht.'],
  },
  more: {
    31: ['Gibt es keine Treffer, schlägt die Suche die meistgelesenen Anleitungen vor.'],
    51: ['Bei neuen Kunden sind alle eingeschaltet.', 'Jede E-Mail enthält einen Link, der diesen Abschnitt öffnet.', 'Die Bestellbestätigung kommt immer, und das steht dort auch.'],
    52: ['Jeder Status hat eine eigene Betreffzeile.', 'Ein Button öffnet die Bestellung im Shop.'],
    53: ['Auf der Seite der Bestellung steht, wann jede Benachrichtigung gesendet wurde.'],
    54: ['„Letzter Monat“ und „Dieses Jahr“ sind einen Klick entfernt.', 'Gibt es in diesem Zeitraum keine Bestellungen, sagt die Seite das und bietet an, ihn zurückzusetzen.'],
  },
  anything: 'Das hier ist eine Demo, meine Antworten stehen also schon fest. Alles andere ist echt: Ändere die Uhrzeit, die Reihenfolge oder die Limits, oder starte eine sofort.',
  ask: 'Leg für heute Nacht bereit, was von den Benachrichtigungen fertig ist, dazu den Datumsfilter und die Absage per E-Mail.',
  reply: 'Sie sind gespeichert und lassen sich ohne dich bauen. Ich schlage diese Reihenfolge vor:',
  reason: 'Die Kette zuerst: Die anderen hängen nicht von ihr ab, und sie dauert am längsten.',
}
const en: NightText = {
  shop: 'online-shop', booking: 'booking-app', web: 'website', laptop: 'Home laptop',
  missions: { chain: 'Order notices', dates: 'Filter by date', email: 'Order email', choose: 'Choose notices', week: 'Free slots by week', cancel: 'Cancel by email', remind: 'Appointment reminder', search: 'Search the guides', home: 'Home page in French' },
  chain: 'Order notices',
  specs: { 17: 'See the free slots by week', 18: 'Choose who attends', 19: 'Cancel a booking from the email', 20: 'Remind the day before the appointment', 31: 'Search the guides', 32: 'Home page in French', 51: 'Choose which notices to receive', 52: 'Email with the order status', 53: 'Send the notice when an order changes', 54: 'Filter orders by date', 55: 'Save the delivery address' },
  steps: { week: 'Mark the slots that are taken', email: 'Write the email of each status', search: 'Sort the results' },
  about: {
    17: ['To offer another day, whoever answers the phone opens the calendar day by day.', 'The calendar shows the free slots of a whole week at a glance.', 'The calendar has a week view, beside the day view.', 'Each day shows its free slots, and the ones that are taken look different.', 'Two arrows go to the week before and to the next one.', 'Pressing a free slot opens a new booking with that day and time.', 'On a phone, the days go one under the other.'],
    18: ['Customers ask for a person by name, and today that is only written in a note.', 'When booking, the customer can choose who attends them.', 'The booking shows the people who do that service, with their name and picture.', '“Anyone” is the first choice, and it shows everybody’s free slots.', 'With a person chosen, only their free slots are shown.', 'The confirmation says who will attend.'],
    19: ['To cancel, customers have to call, and many simply do not come.', 'The confirmation email has a button that cancels the booking.', 'The email has a “Cancel booking” button.', 'Before cancelling, a page says which booking it is and asks.', 'Once it is cancelled, its slot is free again.', 'The customer gets an email that confirms it.', 'Two hours before the appointment the button stops working and says who to call.', 'Pressed again, it says that the booking is already cancelled.'],
    20: ['Some customers forget their appointment, and that slot is lost.', 'Each customer gets a reminder the day before, with the time and the address.', 'The reminder goes out the day before at ten in the morning.', 'It says the day, the time, the service and the address.', 'It has the button that cancels the booking.', 'A cancelled booking sends no reminder.', 'The business can turn it off in its settings.'],
    32: ['Visitors who speak French leave the home page without knowing what the app does.', 'The home page can be read in French.', 'A menu in the header changes the language.', 'Whoever arrives with a browser in French sees it in French from the first time.', 'Every text is translated, the buttons and the descriptions of the images too.', 'Search engines find each language at its own address.'],
    55: ['Whoever orders again has to type their address every time.', 'The shop remembers the address and offers it in the next order.', 'At checkout, the last address is already filled in.', 'In their account, the customer can add, change and delete addresses.', 'The address of an order already placed does not change.'],
  },
  more: {
    31: ['When nothing is found, it suggests the guides that are read the most.'],
    51: ['A new customer has all of them switched on.', 'Each email has a link that opens that section.', 'The order confirmation is always sent, and the section says so.'],
    52: ['Each status has its own subject line.', 'A button opens the order in the shop.'],
    53: ['The page of the order says when each notice was sent.'],
    54: ['“Last month” and “This year” are one click away.', 'With no orders in that range, the page says so and offers to clear it.'],
  },
  anything: 'This is a demo, so my answers are written in advance. The rest is real: change the time, the order or the limits, or launch one now.',
  ask: 'Leave what is ready of the notices, the date filter and cancelling from the email for tonight.',
  reply: 'They are saved and can be built without you. I suggest this order:',
  reason: 'The chain first: the others do not depend on it and it takes the longest.',
}
const fr: NightText = {
  shop: 'boutique-en-ligne', booking: 'appli-reservations', web: 'site-web', laptop: 'Portable de la maison',
  missions: { chain: 'Notifications de commande', dates: 'Filtrer par date', email: 'E-mail de commande', choose: 'Choisir les notifications', week: 'Créneaux par semaine', cancel: 'Annuler par e-mail', remind: 'Rappel du rendez-vous', search: 'Recherche dans les guides', home: 'Page d’accueil en anglais' },
  chain: 'Notifications de commande',
  specs: { 17: 'Voir les créneaux libres par semaine', 18: 'Choisir la personne qui reçoit', 19: 'Annuler une réservation depuis l’e-mail', 20: 'Rappeler le rendez-vous la veille', 31: 'Recherche dans les guides', 32: 'Version anglaise de la page d’accueil', 51: 'Choisir les notifications à recevoir', 52: 'E-mail avec l’état de la commande', 53: 'Envoyer la notification quand une commande change', 54: 'Filtrer les commandes par date', 55: 'Enregistrer l’adresse de livraison' },
  steps: { week: 'Marquer les créneaux pris', email: 'Écrire l’e-mail de chaque état', search: 'Trier les résultats' },
  about: {
    17: ['Pour proposer un autre jour, la personne qui répond au téléphone ouvre le calendrier jour après jour.', 'Le calendrier montre d’un coup d’œil les créneaux libres de toute la semaine.', 'Le calendrier a une vue par semaine, à côté de la vue par jour.', 'Chaque jour affiche ses créneaux libres, et ceux qui sont pris se distinguent.', 'Deux flèches mènent à la semaine précédente et à la suivante.', 'Un clic sur un créneau libre ouvre une nouvelle réservation pour ce jour et cette heure.', 'Sur un téléphone, les jours sont placés les uns sous les autres.'],
    18: ['Les clients demandent une personne par son nom, et cela n’est noté que dans un commentaire.', 'Au moment de réserver, le client peut choisir qui le reçoit.', 'La réservation montre les personnes qui assurent ce service, avec leur nom et leur photo.', '« Peu importe » est le premier choix et montre les créneaux de tout le monde.', 'Quand une personne est choisie, seuls ses créneaux libres apparaissent.', 'La confirmation indique qui recevra le client.'],
    19: ['Pour annuler, il faut téléphoner, et beaucoup ne viennent tout simplement pas.', 'L’e-mail de confirmation contient un bouton qui annule la réservation.', 'L’e-mail contient un bouton « Annuler la réservation ».', 'Avant d’annuler, une page rappelle de quelle réservation il s’agit et demande confirmation.', 'Une fois la réservation annulée, son créneau redevient libre.', 'Le client reçoit un e-mail qui le confirme.', 'Deux heures avant le rendez-vous, le bouton ne fonctionne plus et indique qui appeler.', 'Un second clic indique que la réservation est déjà annulée.'],
    20: ['Certains clients oublient leur rendez-vous, et ce créneau est perdu.', 'Chaque client reçoit un rappel la veille, avec l’heure et l’adresse.', 'Le rappel part la veille à dix heures du matin.', 'Il indique le jour, l’heure, le service et l’adresse.', 'Il contient le bouton qui annule la réservation.', 'Une réservation annulée n’envoie pas de rappel.', 'L’établissement peut le désactiver dans ses réglages.'],
    32: ['Les visiteurs qui ne parlent pas français quittent la page d’accueil sans savoir ce que fait l’application.', 'La page d’accueil peut se lire en anglais.', 'Un menu dans l’en-tête change la langue.', 'Avec un navigateur en anglais, la page s’affiche en anglais dès la première visite.', 'Tous les textes sont traduits, y compris les boutons et la description des images.', 'Les moteurs de recherche trouvent chaque langue à sa propre adresse.'],
    55: ['Pour commander à nouveau, il faut ressaisir son adresse à chaque fois.', 'La boutique retient l’adresse et la propose à la commande suivante.', 'Au moment de payer, la dernière adresse est déjà remplie.', 'Dans son compte, le client peut ajouter, modifier et supprimer des adresses.', 'L’adresse d’une commande déjà passée ne change pas.'],
  },
  more: {
    31: ['Sans résultat, la recherche propose les guides les plus lus.'],
    51: ['Pour un nouveau client, elles sont toutes activées.', 'Chaque e-mail contient un lien qui ouvre cette section.', 'La confirmation de commande est toujours envoyée, et la section l’indique.'],
    52: ['Chaque état a son propre objet.', 'Un bouton ouvre la commande dans la boutique.'],
    53: ['La page de la commande indique quand chaque notification a été envoyée.'],
    54: ['« Le mois dernier » et « Cette année » sont à un clic.', 'S’il n’y a aucune commande sur cette période, la page le dit et propose de l’effacer.'],
  },
  anything: 'Ceci est une démonstration : mes réponses sont écrites à l’avance. Le reste est réel : changez l’heure, l’ordre ou les limites, ou lancez-en une maintenant.',
  ask: 'Programme pour ce soir ce qui est prêt dans les notifications, le filtre par date et l’annulation depuis l’e-mail.',
  reply: 'Elles sont enregistrées et peuvent être construites en votre absence. Je vous propose cet ordre :',
  reason: 'La chaîne d’abord : les autres n’en dépendent pas, et c’est la plus longue.',
}
const pt: NightText = {
  shop: 'loja-online', booking: 'app-reservas', web: 'site', laptop: 'Portátil de casa',
  missions: { chain: 'Avisos de encomendas', dates: 'Filtrar por data', email: 'E-mail da encomenda', choose: 'Escolher avisos', week: 'Horários por semana', cancel: 'Cancelar por e-mail', remind: 'Lembrar a marcação', search: 'Pesquisa nos guias', home: 'Página inicial em inglês' },
  chain: 'Avisos de encomendas',
  specs: { 17: 'Ver os horários livres por semana', 18: 'Escolher quem atende', 19: 'Cancelar uma reserva a partir do e-mail', 20: 'Lembrar a marcação na véspera', 31: 'Pesquisa nos guias', 32: 'Versão inglesa da página inicial', 51: 'Escolher que avisos receber', 52: 'E-mail com o estado da encomenda', 53: 'Enviar o aviso quando uma encomenda muda', 54: 'Filtrar encomendas por data', 55: 'Guardar a morada de entrega' },
  steps: { week: 'Assinalar os horários ocupados', email: 'Escrever o e-mail de cada estado', search: 'Ordenar os resultados' },
  about: {
    17: ['Para propor outro dia, quem atende o telefone abre o calendário dia a dia.', 'O calendário mostra de relance os horários livres da semana inteira.', 'O calendário tem uma vista de semana, ao lado da vista de dia.', 'Cada dia mostra os seus horários livres, e os ocupados distinguem-se.', 'Duas setas levam à semana anterior e à seguinte.', 'Um clique num horário livre abre uma reserva nova com esse dia e essa hora.', 'No telemóvel, os dias ficam uns por baixo dos outros.'],
    18: ['Os clientes pedem uma pessoa pelo nome, e hoje isso só fica escrito numa nota.', 'Ao reservar, o cliente pode escolher quem o atende.', 'A reserva mostra quem presta esse serviço, com o nome e a fotografia.', '«Qualquer pessoa» é a primeira opção e mostra os horários de todos.', 'Com uma pessoa escolhida, só se veem os seus horários livres.', 'A confirmação diz quem vai atender.'],
    19: ['Para cancelar é preciso telefonar, e muitos simplesmente não aparecem.', 'O e-mail de confirmação tem um botão que cancela a reserva.', 'O e-mail tem um botão «Cancelar reserva».', 'Antes de cancelar, uma página diz de que reserva se trata e pergunta.', 'Depois de cancelada, o seu horário volta a ficar livre.', 'O cliente recebe um e-mail a confirmar.', 'Duas horas antes da marcação, o botão deixa de funcionar e diz a quem telefonar.', 'Se for premido outra vez, diz que a reserva já está cancelada.'],
    20: ['Há clientes que se esquecem da marcação, e esse horário perde-se.', 'Cada cliente recebe um lembrete na véspera, com a hora e a morada.', 'O lembrete sai na véspera às dez da manhã.', 'Diz o dia, a hora, o serviço e a morada.', 'Traz o botão que cancela a reserva.', 'Uma reserva cancelada não envia lembrete.', 'O estabelecimento pode desativá-lo nas suas definições.'],
    32: ['Quem não fala português sai da página inicial sem saber o que a app faz.', 'A página inicial pode ser lida em inglês.', 'Um menu no cabeçalho muda o idioma.', 'Quem chega com o navegador em inglês vê-a em inglês logo da primeira vez.', 'Todos os textos estão traduzidos, incluindo os botões e as descrições das imagens.', 'Os motores de busca encontram cada idioma no seu próprio endereço.'],
    55: ['Quem volta a comprar tem de escrever a morada de cada vez.', 'A loja lembra-se da morada e propõe-na na encomenda seguinte.', 'No pagamento, a última morada já está preenchida.', 'Na sua conta, o cliente pode adicionar, alterar e apagar moradas.', 'A morada de uma encomenda já feita não muda.'],
  },
  more: {
    31: ['Sem resultados, sugere os guias mais lidos.'],
    51: ['Um cliente novo tem-nos todos ativados.', 'Cada e-mail tem uma ligação que abre essa secção.', 'A confirmação da encomenda é sempre enviada, e a secção di-lo.'],
    52: ['Cada estado tem o seu próprio assunto.', 'Um botão abre a encomenda na loja.'],
    53: ['A página da encomenda diz quando cada aviso foi enviado.'],
    54: ['«O mês passado» e «Este ano» estão à distância de um clique.', 'Se não houver encomendas nesse intervalo, a página di-lo e propõe limpá-lo.'],
  },
  anything: 'Isto é uma demonstração, por isso as minhas respostas estão escritas de antemão. O resto é a sério: altere a hora, a ordem ou os limites, ou lance uma agora.',
  ask: 'Deixe para esta noite o que estiver pronto dos avisos, do filtro por data e do cancelamento a partir do e-mail.',
  reply: 'Estão guardadas e podem ser construídas sem si. Proponho esta ordem:',
  reason: 'A cadeia primeiro, porque as outras não dependem dela e é a mais longa.',
}
const it: NightText = {
  shop: 'negozio-online', booking: 'app-prenotazioni', web: 'sito', laptop: 'Portatile di casa',
  missions: { chain: 'Avvisi sugli ordini', dates: 'Filtrare per data', email: 'Email dell’ordine', choose: 'Scegliere gli avvisi', week: 'Orari per settimana', cancel: 'Disdire via email', remind: 'Promemoria appuntamento', search: 'Ricerca nelle guide', home: 'Home page in inglese' },
  chain: 'Avvisi sugli ordini',
  specs: { 17: 'Vedere gli orari liberi per settimana', 18: 'Scegliere chi riceve il cliente', 19: 'Disdire una prenotazione dall’email', 20: 'Ricordare l’appuntamento il giorno prima', 31: 'Ricerca nelle guide', 32: 'Versione inglese della home page', 51: 'Scegliere quali avvisi ricevere', 52: 'Email con lo stato dell’ordine', 53: 'Inviare l’avviso quando un ordine cambia', 54: 'Filtrare gli ordini per data', 55: 'Salvare l’indirizzo di consegna' },
  steps: { week: 'Segnare gli orari occupati', email: 'Scrivere l’email di ogni stato', search: 'Ordinare i risultati' },
  about: {
    17: ['Per proporre un altro giorno, chi risponde al telefono apre il calendario giorno per giorno.', 'Il calendario mostra a colpo d’occhio gli orari liberi di tutta la settimana.', 'Il calendario ha una vista settimanale, accanto a quella giornaliera.', 'Ogni giorno mostra i suoi orari liberi, e quelli occupati si distinguono.', 'Due frecce portano alla settimana precedente e a quella successiva.', 'Un clic su un orario libero apre una nuova prenotazione con quel giorno e quell’ora.', 'Sul telefono i giorni sono uno sotto l’altro.'],
    18: ['I clienti chiedono una persona per nome, e oggi resta scritto solo in una nota.', 'Quando prenota, il cliente può scegliere chi lo riceve.', 'La prenotazione mostra chi offre quel servizio, con nome e foto.', '«Chiunque» è la prima scelta e mostra gli orari di tutti.', 'Scelta una persona, si vedono solo i suoi orari liberi.', 'La conferma dice chi riceverà il cliente.'],
    19: ['Per disdire bisogna telefonare, e molti semplicemente non si presentano.', 'L’email di conferma ha un pulsante che disdice la prenotazione.', 'L’email ha un pulsante «Disdici la prenotazione».', 'Prima di disdire, una pagina dice di quale prenotazione si tratta e chiede conferma.', 'Una volta disdetta, il suo orario torna libero.', 'Il cliente riceve un’email che lo conferma.', 'Due ore prima dell’appuntamento il pulsante smette di funzionare e dice chi chiamare.', 'Premuto di nuovo, dice che la prenotazione è già disdetta.'],
    20: ['Alcuni clienti dimenticano l’appuntamento, e quell’orario va perso.', 'Ogni cliente riceve un promemoria il giorno prima, con l’ora e l’indirizzo.', 'Il promemoria parte il giorno prima alle dieci del mattino.', 'Dice il giorno, l’ora, il servizio e l’indirizzo.', 'Contiene il pulsante che disdice la prenotazione.', 'Una prenotazione disdetta non invia promemoria.', 'L’attività può disattivarlo nelle sue impostazioni.'],
    32: ['Chi non parla italiano lascia la home page senza sapere che cosa fa l’app.', 'La home page si può leggere in inglese.', 'Un menu nell’intestazione cambia la lingua.', 'Chi arriva con il browser in inglese la vede in inglese fin dalla prima volta.', 'Tutti i testi sono tradotti, compresi i pulsanti e le descrizioni delle immagini.', 'I motori di ricerca trovano ogni lingua al suo indirizzo.'],
    55: ['Chi ordina di nuovo deve riscrivere l’indirizzo ogni volta.', 'Il negozio ricorda l’indirizzo e lo propone nell’ordine successivo.', 'Al pagamento, l’ultimo indirizzo è già compilato.', 'Nel suo account il cliente può aggiungere, modificare ed eliminare indirizzi.', 'L’indirizzo di un ordine già fatto non cambia.'],
  },
  more: {
    31: ['Se non trova nulla, propone le guide più lette.'],
    51: ['Un nuovo cliente li ha tutti attivi.', 'Ogni email ha un link che apre quella sezione.', 'La conferma dell’ordine parte sempre, e la sezione lo dice.'],
    52: ['Ogni stato ha il suo oggetto.', 'Un pulsante apre l’ordine nel negozio.'],
    53: ['La pagina dell’ordine dice quando è stato inviato ogni avviso.'],
    54: ['«Il mese scorso» e «Quest’anno» sono a un clic.', 'Se in quell’intervallo non ci sono ordini, la pagina lo dice e propone di toglierlo.'],
  },
  anything: 'Questa è una demo, quindi le mie risposte sono scritte in anticipo. Il resto è vero: cambia l’ora, l’ordine o i limiti, oppure lanciane una adesso.',
  ask: 'Lascia per stanotte quello che è pronto degli avvisi, il filtro per data e la disdetta dall’email.',
  reply: 'Sono salvate e si possono costruire senza di te. Ti propongo quest’ordine:',
  reason: 'Prima la catena: le altre non dipendono da lei ed è la più lunga.',
}
const zh: NightText = {
  shop: 'online-shop', booking: 'booking-app', web: 'website', laptop: '家里的笔记本电脑',
  missions: { chain: '订单通知', dates: '按日期筛选', email: '订单邮件', choose: '选择通知', week: '每周空闲时段', cancel: '通过邮件取消', remind: '预约提醒', search: '搜索指南', home: '英文首页' },
  chain: '订单通知',
  specs: { 17: '按周查看空闲时段', 18: '选择接待人员', 19: '从邮件中取消预约', 20: '提前一天提醒预约', 31: '搜索指南', 32: '首页的英文版', 51: '选择接收哪些通知', 52: '包含订单状态的邮件', 53: '订单变化时发送通知', 54: '按日期筛选订单', 55: '保存收货地址' },
  steps: { week: '标出已被占用的时段', email: '为每种状态撰写邮件', search: '对结果排序' },
  about: {
    17: ['想换一天时，接电话的人只能在日历里一天一天地翻。', '在日历上一眼就能看到整周的空闲时段。', '日历在日视图旁边增加了周视图。', '每天显示自己的空闲时段，已被占用的一眼就能区分。', '两个箭头分别切换到上一周和下一周。', '点击一个空闲时段，就会以该日期和时间新建预约。', '在手机上，各天自上而下排列。'],
    18: ['客户会点名找某个人，而现在只能写在备注里。', '预约时，客户可以选择由谁接待。', '预约页面列出提供该服务的人员，带姓名和照片。', '“不限”排在第一位，会显示所有人的空闲时段。', '选定某个人后，只显示这个人的空闲时段。', '确认信息会写明由谁接待。'],
    19: ['要取消只能打电话，很多人干脆就不来了。', '确认邮件里有一个可以取消预约的按钮。', '邮件里有“取消预约”按钮。', '取消之前，会有一个页面说明是哪个预约并请客户确认。', '取消后，该时段重新变为空闲。', '客户会收到一封确认取消的邮件。', '预约开始前两小时，按钮不再可用，并告诉客户该打给谁。', '再次点击时，会提示该预约已经取消。'],
    20: ['有些客户会忘记预约，那个时段就白白浪费了。', '每位客户都会在前一天收到提醒，包含时间和地址。', '提醒在前一天上午十点发出。', '提醒写明日期、时间、服务和地址。', '提醒里带有取消预约的按钮。', '已取消的预约不会发送提醒。', '商家可以在设置里关闭提醒。'],
    32: ['不懂中文的访客离开首页时，还不知道这个应用是做什么的。', '首页可以用英文阅读。', '页眉里的菜单可以切换语言。', '浏览器语言为英文的访客，第一次打开就会看到英文。', '所有文字都已翻译，包括按钮和图片说明。', '搜索引擎能在各自的地址找到每种语言。'],
    55: ['再次下单的客户每次都要重新填写地址。', '商店会记住地址，并在下次下单时自动给出。', '结账时，上次的地址已经填好。', '客户可以在账户里添加、修改和删除地址。', '已经下的订单，地址不会改变。'],
  },
  more: {
    31: ['没有结果时，会推荐阅读最多的指南。'],
    51: ['新客户的通知默认全部开启。', '每封邮件都有打开该板块的链接。', '订单确认邮件始终会发送，该板块会说明这一点。'],
    52: ['每种状态都有自己的邮件主题。', '点击按钮可在商店中打开该订单。'],
    53: ['订单页面会显示每条通知的发送时间。'],
    54: ['“上个月”和“今年”只需点击一下。', '该时间段内没有订单时，页面会说明并提供清除选项。'],
  },
  anything: '这是演示，我的回答是事先写好的。其余都是真的：你可以更改时间、顺序或上限，也可以立即启动一个。',
  ask: '通知、日期筛选和从邮件取消中，已经准备好的都安排到今晚。',
  reply: '它们都已保存，你不在也可以构建。我建议按这个顺序：',
  reason: '先构建这条链：其他的不依赖它，而且它用时最长。',
}
const ja: NightText = {
  shop: 'online-shop', booking: 'booking-app', web: 'website', laptop: '自宅のノートパソコン',
  missions: { chain: '注文通知', dates: '日付で絞り込み', email: '注文メール', choose: '通知の選択', week: '週ごとの空き枠', cancel: 'メールで取り消し', remind: '予約のお知らせ', search: 'ガイドの検索', home: '英語のトップページ' },
  chain: '注文通知',
  specs: { 17: '空き枠を週ごとに見る', 18: '担当者を選ぶ', 19: 'メールから予約を取り消す', 20: '予約の前日に知らせる', 31: 'ガイドの検索', 32: 'トップページの英語版', 51: '受け取る通知を選ぶ', 52: '注文状況を知らせるメール', 53: '注文が変わったら通知を送信', 54: '注文を日付で絞り込む', 55: '配送先の住所を保存' },
  steps: { week: '埋まっている枠に印を付ける', email: '状況ごとのメールを書く', search: '結果を並べ替える' },
  about: {
    17: ['別の日を提案するとき、電話を受けた人はカレンダーを 1 日ずつ開いて確認している。', 'カレンダーで、1 週間分の空き枠がひと目で分かる。', 'カレンダーに、日表示と並んで週表示がある。', '各日に空き枠が表示され、埋まっている枠と見分けられる。', '2 つの矢印で、前の週と次の週に移動できる。', '空き枠を押すと、その日時で新しい予約が開く。', 'スマートフォンでは、日が縦に並ぶ。'],
    18: ['顧客は担当者を名前で指定するが、今はメモに書かれるだけになっている。', '予約するときに、顧客が担当者を選べる。', '予約画面に、そのサービスの担当者が名前と写真付きで表示される。', '最初の選択肢は「指名なし」で、全員の空き枠が表示される。', '担当者を選ぶと、その人の空き枠だけが表示される。', '確認の連絡に、担当者の名前が書かれている。'],
    19: ['取り消すには電話するしかなく、連絡なしで来ない人も多い。', '確認メールに、予約を取り消すボタンがある。', 'メールに「予約を取り消す」ボタンがある。', '取り消す前に、どの予約かを示して確認するページが開く。', '取り消すと、その枠は再び空きになる。', '取り消しを確認するメールが顧客に届く。', '予約の 2 時間前からはボタンが使えなくなり、電話の連絡先が表示される。', 'もう一度押すと、すでに取り消し済みだと表示される。'],
    20: ['予約を忘れる顧客がいて、その枠が無駄になっている。', 'どの顧客にも、前日に時刻と住所を書いたお知らせが届く。', 'お知らせは前日の午前 10 時に送られる。', '日付、時刻、サービス、住所が書かれている。', '予約を取り消すボタンが付いている。', '取り消された予約には、お知らせを送らない。', '店舗は設定でお知らせをオフにできる。'],
    32: ['日本語が読めない人は、何のアプリか分からないままトップページを離れてしまう。', 'トップページを英語で読める。', 'ヘッダーのメニューで言語を切り替えられる。', 'ブラウザーの言語が英語なら、初回から英語で表示される。', 'ボタンや画像の説明も含め、すべての文章が翻訳されている。', '検索エンジンが、言語ごとに別のアドレスで見つけられる。'],
    55: ['もう一度注文する人は、毎回住所を入力し直している。', 'ショップが住所を覚えていて、次の注文で提案する。', '支払い画面に、前回の住所が入力済みで表示される。', 'アカウントページで、住所の追加、変更、削除ができる。', '確定した注文の住所は変わらない。'],
  },
  more: {
    31: ['見つからないときは、よく読まれているガイドを提案する。'],
    51: ['新しい顧客は、最初はすべてオンになっている。', 'どのメールにも、そのセクションを開くリンクがある。', '注文確認のメールは必ず送られ、その旨がセクションに書かれている。'],
    52: ['状況ごとに、メールの件名が違う。', 'ボタンを押すと、ショップでその注文が開く。'],
    53: ['注文のページに、各通知を送った日時が表示される。'],
    54: ['「先月」と「今年」はワンクリックで選べる。', 'その期間に注文がなければ、そのことを伝え、期間の解除を提案する。'],
  },
  anything: 'これはデモなので、私の回答はあらかじめ用意されています。それ以外は本物です。時刻、順番、上限を変えたり、今すぐ起動したりできます。',
  ask: '通知、日付での絞り込み、メールからの取り消しのうち、準備ができたものを今夜に予約して。',
  reply: '保存済みで、あなたがいなくても実装できます。この順番を提案します。',
  reason: 'チェーンを先にします。ほかの Spec はこれに依存せず、いちばん時間がかかるためです。',
}
export const nightText = (language: string): NightText => ({ es, de, fr, pt, it, zh, ja } as Record<string, NightText>)[language] ?? en
