# Avvisare altri strumenti con i webhook

Un webhook invia un messaggio a un altro strumento, come una chat di team o la tua CI, quando una Spec si sposta. Configurali in **Impostazioni ▸ Webhooks**.

## Aggiungerne uno

1. Inserisci l’**URL del webhook**.
2. Scegli gli eventi: **Spec avviata** (è in costruzione, dal vivo o da sola), **Spec consegnata**, **Spec interrotta**, **Spec chiusa** e **Spec scartata**.
3. Facoltativamente aggiungi un segreto di firma. Ogni richiesta viene allora firmata nell’intestazione `X-Specrails-Signature`, così chi la riceve può controllare che venga dal tuo Specrails.
4. Scegli **Aggiungi webhook**, poi **Invia ping di test** per provarlo.

**Disabilita** mette in pausa un webhook senza rimuoverlo.

## Cosa trasporta

Ogni messaggio nomina l’evento e la Spec: il suo numero e titolo, lo stato che ha lasciato e quello che ha raggiunto, se viene costruita dal vivo o da sola, la regola che l’ha fermata e la sua pull request una volta consegnata. Non trasporta mai il testo della Spec, il tuo codice o le tue conversazioni. Le richieste partono dal tuo computer, quindi l’indirizzo deve essere raggiungibile da lì.
