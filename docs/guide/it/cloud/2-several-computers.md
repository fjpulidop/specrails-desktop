# Lavorare da più computer {#several-computers}

I computer che fai entrare hanno gli stessi progetti in un profilo. Ciò che fai su uno si vede sugli altri in pochi secondi, finché hanno Specrails aperto, e ciò che hai iniziato su uno può proseguire su un altro.

## Aprire i progetti su questo computer {#open-projects}

Scegli il profilo nella barra del titolo. Nella barra laterale, un progetto che non è ancora su questo computer ha **Apri qui…**. Di’ come:

- **Clonalo**: Specrails clona il suo repository da GitHub, con le credenziali Git di questo computer.
- **Usa una cartella**: hai già una copia dello stesso repository.
- **Usa un progetto**: è già in Specrails su questo computer. Le sue Spec e le sue missioni si uniscono a quelle nel cloud.

**Apri tutto qui…** apre l’intero profilo. Specrails usa ciò che questo computer ha già, clona il resto, un progetto dopo l’altro, e lascia a te ciò che non può fare, come un repository che non è su GitHub. Continua anche se chiudi la finestra.

Poi scegli **Che cosa manca su questo computer**, nel menu del profilo, in **Impostazioni ▸ Profili**. Elenca i programmi, gli accessi, le variabili d’ambiente e i repository di cui quei progetti hanno bisogno.

## Vedere cosa fanno gli altri

- **Una Spec o una catena** dice quale computer la sta costruendo, e una Spec dice anche a che passo è.
- **Una missione** dice su quale computer è, e da quanto tempo il suo agente è al lavoro. Puoi leggerla qui man mano che cresce: ciò che dice l’agente arriva circa una volta al minuto.
- **Ciò che ti aspetta lì** si vede nella sua Spec o nella sua missione. Rispondi su quel computer, oppure da questo se l’altro [accetta le sue richieste](3-ask-another-computer.md).

## Continuare qui {#continue-here}

Un solo computer alla volta costruisce una Spec o scrive in una missione. Per proseguirla su questo, aprila e scegli **Continua qui**. L’altro computer si ferma appena lo sa.

Per scegliere tu il computer, apri il menu con il suo nome nel riquadro in cui scrivi. In una missione nuova dice dove inizia; in una aperta, scegliere un altro computer la porta lì. L’altro deve essere acceso e [accettare richieste](3-ask-another-computer.md) da questo. Sul telefono lo stesso menu è a sinistra del progetto e, in una missione aperta, compare toccandone il titolo. I file allegati su questo computer non seguono una missione che inizia su un altro.

- **Una Spec** che era in costruzione aspetta qui, ferma, finché non la avvii. Parte da ciò che era già stato consegnato o, se non c’era nulla, dal branch del progetto. Il lavoro non consegnato resta sull’altro computer.
- **Una Spec di una catena** arriva con tutta la catena, che aspetta finché non la lanci di nuovo.
- **Una missione** prosegue dai suoi messaggi. L’agente di qui sa ciò che è stato detto, non ciò che l’altro ricordava in più, e le modifiche non inviate al repository restano lì.
- **Una missione che sta costruendo una Spec** arriva con quella Spec. Specrails te lo dice prima che tu dica di sì.

## Decidere tra due modifiche {#conflicts}

Specrails mette insieme ciò che ha cambiato ogni computer. Ti chiede di scegliere solo quando la stessa cosa è cambiata su due di essi: il menu dice **Richiede la tua attenzione**, e **Impostazioni ▸ Profili** mostra entrambe le versioni. Scegli **Tieni questa** o **Usa l’altra**. Se una delle due si può solo leggere, copia ciò che ti serve e scegli **Chiudi**.

Se due computer hanno dato lo stesso numero a due Spec, una delle due ne riceve un altro e Specrails te lo dice.

## Senza connessione {#offline}

Se questo computer non raggiunge il cloud, tu continui a lavorare. Ciò che cambi aspetta qui e sale quando la connessione torna, e una costruzione già iniziata prosegue.

La connessione ti serve invece per avviare una costruzione, per consegnare, per unire e per continuare qui ciò che è su un altro computer.

## Quanto spendono {#spending}

Quando un altro computer ha speso qualcosa, le **Statistiche** sommano tutto e dicono, sotto il totale, quanto ha speso ciascuno. In alto, scegli **Tutti i computer** o **Questo computer**. Gli altri condividono quanto hanno speso al giorno, non ogni chiamata, quindi **Top Spec** e **Tutte le invocazioni** mostrano solo ciò che ha fatto questo computer.

I limiti di spesa contano separatamente su ogni computer. Con un limite giornaliero di 10 dollari, due computer possono spenderne 20 in tutto. Una Spec che continui su un altro ha lì di nuovo tutto il suo limite.

## Da sapere

- **Un computer spento conserva ciò che stava facendo**, e prosegue quando torna. Se non tornerà più, [rimuovilo](5-keys-and-account.md#remove): in [Da gestire](../getting-started/7-the-inbox.md), gli altri dicono allora **Non la costruisce più nessuno**, e puoi continuarla tu.
- **Aggiorna Specrails su tutti.** Su un computer con una versione più vecchia, un profilo scritto da una più recente è di sola lettura.
- **I comandi aspettano il tuo sì.** Un controllo o una prova scritti su un altro computer non vengono eseguiti su questo finché non li accetti, in **Impostazioni del progetto ▸ Comandi di verifica** o quando lanci la Spec.
- **Ciò che elimini si elimina su tutti.** Una Spec o una missione che elimini va in **Eliminati di recente** su ogni computer.
