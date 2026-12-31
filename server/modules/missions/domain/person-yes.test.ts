import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { asksToStop, onlyAsks, readAs, readOrder, type Reading, type YesTo } from './person-yes'

/** What people answer to "shall I save it and have it built?" and to "shall I deliver it?", in the languages of the app and a few more. */
const YES: Record<'agree' | 'deliver', string[]> = {
  agree: [
    'Yes', 'yes please', 'yep, do it', 'ok go', 'Go ahead, thanks!', 'Sure, go for it!', 'Looks good to me, build it', 'yesss', '👍',
    'Sí.', 'si', 'dale', 'Vale, adelante', 'Constrúyela', 'Mejor así. Hazlo', 'siii, dale caña', 'Perfecto, adelante cuando quieras', 'contruyela ya porfa',
    'Oui, vas-y', "D'accord, allez-y.", "ok c'est parti", 'Construis-le, merci',
    'Ja, mach das.', "Los geht's!", 'Einverstanden, leg los', 'Fahren Sie bitte fort.',
    'sim, pode ir', 'Vai em frente!', 'Pode construir, obrigado',
    'Sì, procedi', 'va bene, vai pure', 'Perfetto, prosegua pure.',
    '可以，开始吧', '没问题，继续', '好的，就按这个做吧',
    'はい、お願いします', '進めてください', 'OK、進めて',
    'Да, давай', 'tak, dawaj', 'ja, doe maar',
    "Go on, there's a train I have to catch.", 'Hazlo, que mis clientas llevan meses pidiéndolo.',
    'I read it twice and showed it to the others in the shop. The part about the stock is exactly what we were missing, we have been writing it on paper for years and somebody always loses the paper. No changes from me. Go ahead and build it.',
  ],
  deliver: [
    'Deliver it.', 'yes, deliver it please', 'Looks good, ship it!', 'Great work! Push it.', 'open the PR', 'Tested it on my phone and it works. Deliver it.', 'yes', 'yes please', 'go ahead',
    'Entrégala', 'sí, entrégala', 'entrégala ya, gracias', 'Lo he probado y va perfecto. Entrégala.', 'Sí, por favor', 'adelante con la entrega', 'No, entrégala tú',
    'Livre-la.', 'oui, livre', 'Tu peux la livrer.', 'Tout est bon, livraison validée.',
    'Liefer es aus.', 'ja, ausliefern', 'Mach den Pull Request auf, damit Sabine ihn am Montag sieht.',
    'pode entregar', 'Entrega aprovada.', 'sim, entrega logo',
    'Consegnala.', 'sì, consegna pure', 'Apri la pull request, così Giulia la vede lunedì.',
    '交付吧', '可以交付了', '可以开 pull request 了',
    '納品してください', 'はい、納品をお願いします', 'プルリクエストを作成してください',
    'Entrégala, así Lucía la revisa mañana.', 'Please open the pull request now so Ann can see it on Monday.',
    'I went through the whole order on my laptop and on an old phone, added three things, took one out and used a voucher, and it did what it had to. My brother tried it too and could not break it, and he breaks everything. Deliver it.',
    'He hecho un pedido de prueba entero, con cupón y con otra dirección, y ha salido todo como tenía que salir. El margen de abajo yo lo habría puesto distinto, pero no merece la pena darle más vueltas a eso. Entrégala.',
  ],
}
const NO: Record<'agree' | 'deliver', string[]> = {
  agree: [
    'Wait, let me read it first', 'not yet', 'How would it look in English?', 'What does it change?', 'is it saved', 'Thanks, that is very clear', 'I like it', 'Maybe tomorrow', "Don't build it", "If Ann says it's fine, go ahead",
    '¿Y en inglés cómo se vería la fecha?', 'y cuanto tardaria', 'Me gusta.', 'Perfecto, gracias.', 'Vale, pero antes dime qué archivos tocarías', 'Cuando Marta lo vea, lo hacemos', 'No, contesta ya', 'No lo hagas todavía, quiero pensarlo', 'si te parece bien a ti, adelante', 'Mi socio dice: adelante', 'Hazlo ya. Eso es lo que me dijo Marta esta mañana.',
    'Je préfère attendre.', "Qu'est-ce que ça change ?", "C'est parfait, merci !", 'Mon associé dit de lancer.',
    'Moment noch', 'Wie lange dauert das?', 'Sieht super aus, danke!', 'Vielleicht sollten wir warten.',
    'Vou pensar e te falo', 'Quanto tempo leva?', 'Ainda não', 'Ficou ótimo, valeu!',
    'Ci penso e ti dico.', 'Quanto ci vuole?', 'Non ancora', 'Perfetto, grazie mille!',
    '先等等', '要多久？', '做得真好，谢谢！', '等小王看过再做',
    'ちょっと考えます。', 'どのくらいかかりますか', '素晴らしいです、ありがとう！', 'まだやめておきます',
    'Подожди, я подумаю', 'nog niet', '🤔',
    'Yesterday I told the supplier "go ahead" about the boxes and now I regret it, because they sent the wrong ones and nobody picks up the phone. So this time I want to read things calmly. I am going to look at your card with my sister this evening and we will tell you.',
  ],
  deliver: [
    'Which files did you touch?', 'can everybody see it', 'Can you deliver it?', 'Looks great! What did you change?', 'Not sure we should ship this.', 'If the tests pass, ship it.', 'Ship it tomorrow.', "Don't ship it yet", 'My boss said ship it.', 'Looks good.', 'Great, thanks a lot!', 'You did it! Looks great', 'Bien hecho', '¡Es justo eso!', "C'est exactement ça !", 'Gut gemacht!', 'É isso mesmo!', 'Ben fatto!', '做得好', '申し分ないです', 'the build looks good', 'thanks for building it so fast', 'save it', 'Looks good, just fix the typo', 'Yes, but with a semicolon.', 'Go on, but move the button to the left',
    '¿Qué archivos has tocado?', 'que archivos has tocado', '¿La entrego yo?', 'Entrégala cuando Marta diga que sí.', 'Si todo está bien entrégala.', 'No sé si entregarla.', 'no la entregues', 'Me encanta el color', 'Constrúyela', 'Sí, pero cambia el título', 'Entrégala, y cambia el título', 'Mejor la entregamos mañana', 'espera que la mire', 'sí, sí, entrégala así, con las fotos al revés 🙃',
    'Tu peux me dire ce que tu as changé', 'Si tout est bon, livre-la.', 'Ne livre pas encore.', 'Livre-la demain.',
    'liefer es noch nicht aus', 'Kannst du es ausliefern?', 'Wenn alles passt, liefer es aus.', 'Liefer es morgen aus.',
    'La quantité de farine est fausse sur la deuxième page.', 'achei um erro, o total da conta não soma a taxa de entrega',
    'Não entrega ainda.', 'Meu chefe disse pra entregar.', 'entrega só quando a Ana aprovar', 'O botão ficou bom',
    'Non consegnare ancora.', 'Consegna domani.', 'Puoi consegnarlo?', 'Se è tutto a posto, consegna.',
    '先别交付', '可以交付吗？', '明天再交付吧', '老板说可以交付',
    'まだ納品しないでください', '納品してもらえますか？', '明日納品してください', '問題なければ納品してください。',
  ],
}
/** The same yes, with what people tell around it: a "today not", a "my partner says" or a "later" of something else. */
const TOLD: Record<'agree' | 'deliver', string[]> = {
  agree: [
    "Next week the spring stock arrives and I'd love to be using this by then. That plan of yours suits me fine.",
    'I have to pick up the kids so just get on with it. My mum, who trusts nothing with a screen, even nodded at it.',
    'La semana que viene llega el género de primavera y me encantaría estrenarlo con esto. Adelante.',
    'Qué bien, me hace mucha ilusión empezar el año con esto. Adelante, cuando lo tengas me avisas, que yo estaré en el pueblo con la familia.',
    'Lo he leído mientras se hacía el caldo. Lo de los vales regalo ya lo veremos en primavera, que ahora no me da la vida. Así que tira para adelante y ponte con ello.',
    "La semaine prochaine on attaque les soldes, si j'ai ça sous la main ce sera royal. Votre liste me va comme un gant.",
    'Genau so hab ich mir das vorgestellt, leg los. Vielleicht kommt später mal eine Warteliste dazu, aber erst mal reicht das völlig.',
    'Só faltava ele lavar a louça, né? kkk Do jeito que tá escrito me serve que é uma beleza.',
    'La prossima settimana parte la vendemmia e avrò mille cose, quindi una roba così è manna dal cielo. Mi sta benissimo.',
    '没问题，开始做吧。说实话我对电脑一窍不通，之前还担心自己讲得乱七八糟你听不明白。以后生意好了说不定还想加个线上付款，不过现在用不着。',
    '来週から予約が増える時期なので、これがあると本当にありがたいです。ご提案の形で異存ありません。',
  ],
  deliver: [
    'Vale, pues entrégala. Ya la ha visto la gente del almacén y les parece bien, solo me han dicho que a ver si algún día se puede ordenar la lista por número de artículos, pero eso ya lo hablaremos otro día, que hoy no tengo tiempo para más.',
    "Yes, send it. I showed it to Marlon at the counter and he said the font is a bit plain, but he says that about everything. I've got a dentist thing at four so I won't be back on here until tomorrow.",
    "I clicked through every page twice and nothing bothered me, which is rare for me. Please deliver it. One day I'd love a little photo gallery too, but not now.",
    'Perdona que conteste tan tarde, no paraba. Lo acabo de mirar con calma y está como yo quería, entrégalo. Mi hija dice que más adelante podríamos poner fotos, pero eso ya otro día.',
    'Mil gracias, de verdad, me has quitado un peso de encima. Que lo vayan usando los demás, que el lunes empieza la campaña y vamos a ir de cabeza.',
    "Entre l'inventaire et la grippe de mon apprenti, je n'ai eu que ce soir pour regarder. La police est un peu petite à mon goût, je m'en accommoderai. Vous avez mon accord pour la livraison.",
    'Ich hab es mir gerade in Ruhe angesehen und du kannst es abliefern. Meine Frau meint, irgendwann wäre ein Kalender noch schön, aber das hat Zeit.',
    'Olhei tudo com calma e ficou do jeitinho que eu queria, pode entregar. Minha irmã falou que depois quer uma coisa parecida pra lojinha dela, mas isso é outra história.',
    'Oggi in negozio c’era la fila e non ho avuto un attimo. Ho guardato tutto adesso e va benissimo, consegna pure. Mia moglie dice che un domani ci vorrebbero anche le taglie, ma ci pensiamo più avanti.',
    '不好意思回得这么晚，今天店里来了好几拨客人，一直忙到现在。我从头到尾点了一遍，都没有问题，你直接交付吧。我老婆还说以后要是能加个会员积分就好了，不过那是以后的事，现在先不管。',
    '今日はゆっくりお話しする時間がなくてすみません。でも通勤の電車の中で一応全部見て、数え方もちゃんと合っていました。納品して問題ないです。',
  ],
}
/** Stories like those, in which what is told is of what they were asked about. */
const TOLD_NOT: Record<'agree' | 'deliver', string[]> = {
  agree: [
    'Next week the spring stock arrives and I would rather not start anything new until then. It does look lovely, my sister said the same.',
    'La semana que viene llega el género de primavera y no quiero líos hasta entonces. Está muy bien explicado, eso sí.',
    'No la construyas. Mi hermana llega el domingo con los niños y nos sentamos juntos, que a ella le gustan estas cosas.',
    'Mi socio dice que adelante, que él lo tiene clarísimo. Yo todavía no lo he leído entero, que hoy no he parado.',
    'Le plan est clair et ma fille est emballée. Je préfère quand même attendre lundi, le temps que le comptable me réponde.',
    'Klingt alles vernünftig. Meine Frau will es heute Abend noch lesen, vorher mache ich nichts, sonst gibt es Ärger.',
    'Ficou muito bom, parabéns. Mas deixa eu falar com a minha sócia primeiro, ela volta de viagem amanhã.',
    'È scritto bene. Però aspetto che lo veda la dottoressa, è lei che decide, e fino a giovedì non rientra.',
    '写得挺清楚的，辛苦了。不过我得先问问我合伙人，他明天才回来，等他看过再说。',
    'わかりやすくまとまっていて助かります。ただ、店長がまだ見ていないので、明日相談してからお返事します。',
  ],
  deliver: [
    "I was about to tell you to deliver it, but my sister wants to look at it first and she isn't back until Monday. It is lovely, though, really.",
    'Mi socia dice que sí, entrégalo ya, pero yo quiero que lo vea antes también el chico del almacén, que es el que más va a usarlo, y él no viene hasta el lunes.',
    'Entrégala ya, es lo que me ha dicho mi socio por teléfono. Yo no lo tengo tan claro, prefiero mirarla esta tarde con calma cuando cierre la tienda.',
    "J'ai dit à mon frère de livrer les cartons ce matin et il a oublié, comme d'habitude. Ton écran, je le regarde demain à tête reposée.",
    'Mein Chef sagt, liefer es aus. Ich hab aber gesehen, dass die Summe auf der zweiten Seite nicht stimmt, das muss erst weg.',
    'Meu marido falou pra entregar logo. Eu ainda não testei no celular da loja, então segura aí até amanhã.',
    'Il mio capo ha detto di consegnarla subito. Io però ho trovato un prezzo sbagliato nella seconda pagina, prima sistemiamo quello.',
    '老板说可以交付了。不过我刚才试的时候发现第二页的金额不对，这个得先改好，不然客户要骂人的。',
    '部長は「納品していい」と言っていました。でも二ページ目の合計が合っていないので、そこを直すまで待ってください。',
  ],
}
/** What they answer to "shall we build it here together, shall I leave it building on its own, or do I just save it for later?". */
const WAYS: Record<'here' | 'alone' | 'save' | 'none', string[]> = {
  here: [
    'here with me', "let's do it together now", 'I want to watch it happen so lets do it together', 'live please', 'Aquí conmigo', 'Prefiero que lo montemos ahora los dos, así voy viendo.', 'los dos juntos', "Je préfère qu'on le construise ensemble tout de suite.", 'ici avec moi', 'zusammen, jetzt', 'Hier, ich will sehen wie das geht.',
    'Ya se han ido. Aquí conmigo, que quiero verlo', 'aquí mejor, y así lo voy viendo',
    'Quero fazer contigo agora, para ir vendo.', 'aqui comigo', 'Preferisco costruirlo ora con te, così capisco.', 'qui con me', '咱们现在一起做吧', '就在这儿做，我看着', '一緒に作りましょう', 'ここで作ってください。見ながら確認したいです。',
  ],
  alone: [
    'on its own', 'Leave it building on its own please.', "I'd rather you did it alone", 'solo', 'Mejor constrúyela tú solo', 'Déjalo construyendo y luego lo miro.', 'Encárgate tú y me avisas cuando esté.', 'tout seul', 'Laisse-le se construire, je reviens plus tard.', 'alleine', 'Lass es einfach laufen.', 'sozinho', 'Deixa construindo que depois eu vejo.', 'Deixe-o construir sozinho, eu vejo depois.',
    "I've got to go and unload a delivery, so you crack on without me. I'll have a look when the boxes are in.", 'My knees are killing me after standing all day. Can you just get on with it by yourself? I trust you.',
    'Sie dürfen das gern selbstständig fertigstellen. Ich habe bis 18 Uhr durchgehend Kundschaft.', "C'era una coda assurda in posta. Comunque arrangiati pure, quando è pronto lo guardo.",
    'da solo', 'Pensaci tu, grazie.', 'vai avanti da solo poi guardo', '交给你了，做好了我再看。', '自动生成吧，我晚点来看。', '一人で作っておいて', '作っといて、あとで見ます',
  ],
  save: [
    'Not today, keep it for later please.', 'Just save it for later', 'save it without building it', 'Mejor guardarlo.', 'Guárdala sin construir', 'Mejor para después, hoy no me da la vida', 'Mejor otro día, que se me ha inundado el almacén y estoy fregando. No la borres, eh.', 'Guárdala, pero no construyas nada todavía', 'para luego', 'pas maintenant, mets-le de côté', "Enregistre-le pour plus tard, je n'ai pas le temps", 'heute nicht mehr, bitte aufheben', 'Nur speichern', 'agora não dá, guarda por favor', 'guarda pra depois',
    'Can you file it for later? A kid has just been sick in the corridor and I am the only one here.', 'fica para outra altura, pode ser? estou com o bebé ao colo e só tenho uma mão',
    'oggi no, tienilo lì', 'Salvalo e basta', '今天没空，先帮我存一下。', '存着以后再说', 'あとでにするので保存してください。', '今日は時間ないから取っといて',
  ],
  none: [
    'what does on its own mean?', "I'm not sure which one is better", 'let me read it first', '¿cuánto tarda si lo hace solo?', 'no sé si contigo o solo', 'espera, que lo lea mi socia', "c'est quoi la différence ?", 'je dois demander à ma sœur', 'was ist denn besser?', 'ich überlege noch', 'qual é a diferença?', 'preciso ver com o meu sócio', 'che differenza c’è?', 'ci sto pensando',
    '哪个更好？', '等我再想想', 'どちらがいいですか？', 'ちょっと考えさせてください',
  ],
}
const read = (messages: string[], act: YesTo): Array<[string, Reading]> => messages.map(message => [message, readAs(message, act)])
const others = (reading: Array<[string, Reading]>, ...is: Reading[]): Array<[string, Reading]> => reading.filter(([, reading]) => !is.includes(reading))

describe('a yes in what the person writes', () => {
  it('is a clear one, in their own words, with nothing else to press', () => {
    expect(YES.agree.length + YES.deliver.length).toBeGreaterThan(80)
    expect(others(read(YES.agree, 'save'), 'yes', 'look')).toEqual([])
    expect(others(read(YES.deliver, 'deliver'), 'yes', 'look')).toEqual([])
    // Most of them at once: the others are read once more by whoever brings them.
    expect(read(YES.agree, 'save').filter(([, reading]) => reading === 'look').length).toBeLessThan(5)
    expect(read(YES.deliver, 'deliver').filter(([, reading]) => reading === 'look').length).toBeLessThan(5)
  })

  it('is never a question, a "wait", a "when", a "thank you" nor what somebody else said', () => {
    expect(NO.agree.length + NO.deliver.length).toBeGreaterThan(100)
    expect(read(NO.agree, 'save').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
    expect(read(NO.deliver, 'deliver').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
  })

  it('is one with whatever they tell around it, and it is read once more where nothing here can tell', () => {
    expect(others(read(TOLD.agree, 'build'), 'yes', 'look')).toEqual([])
    expect(others(read(TOLD.deliver, 'deliver'), 'yes', 'look')).toEqual([])
  })

  it('is none in a story of what they were asked about', () => {
    expect(read(TOLD_NOT.agree, 'build').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
    expect(read(TOLD_NOT.deliver, 'deliver').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
  })

  it('is to choose how to have it built, or that it is only saved', () => {
    expect(others(read([...WAYS.here, ...WAYS.alone], 'build'), 'yes', 'look')).toEqual([])
    expect(others(read(WAYS.save, 'save'), 'yes', 'look')).toEqual([])
    // Whoever asks for it to be saved does not ask for it to be built, and choosing how is not to deliver it.
    expect(read(WAYS.save, 'build').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
    expect(['solo', 'here with me', 'para luego', 'ensemble'].map(message => readAs(message, 'deliver'))).toEqual(['unclear', 'unclear', 'unclear', 'unclear'])
    expect(read(WAYS.none, 'build').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
    expect(read(WAYS.none, 'save').filter(([, reading]) => reading === 'yes' || reading === 'look')).toEqual([])
  })

  it('is what the app itself offers to press, in each of its languages', () => {
    for (const language of ['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja']) {
      const { card: { agree }, build, tasks } = JSON.parse(readFileSync(join(process.cwd(), 'client/src/locales', language, 'specPanel.json'), 'utf8')) as { card: { agree: Record<string, string> }; build: Record<string, string>; tasks: { deliver: { action: string } } }
      expect(others(read([agree.live!, agree.alone!, agree.plan!, build.live!, build.alone!], 'build'), 'yes'), language).toEqual([])
      expect([readAs(agree.save!, 'save'), readAs(agree.save!, 'build')], language).toEqual(['yes', 'only-save'])
      expect(readAs(tasks.deliver.action, 'deliver'), language).toBe('yes')
    }
  })

  it('is taken back by what is said of it, and not by the same words said of another thing', () => {
    const pairs: Array<[YesTo, string, Reading, string, Reading]> = [
      // Not now, of it or in what they tell.
      ['deliver', 'Entrégala. Hoy no he tenido tiempo de nada y mañana me toca inventario.', 'look', 'Entrégala, pero hoy no.', 'wait'],
      // Whose words those are.
      ['deliver', 'Entrégala ya. Mi socia me dijo ayer que le encanta la portada nueva.', 'look', 'Entrégala ya. Eso me dijo mi socia esta mañana.', 'wait'],
      ['deliver', 'My partner says it is lovely, so deliver it.', 'look', 'My partner says to deliver it.', 'unclear'],
      // Why, right after the order and without a pause.
      ['build', 'Constrúyela que hoy no puedo estar', 'look', 'Constrúyela, pero hoy no', 'wait'],
      // By when, or what comes first.
      ['deliver', 'Ship it before the weekend rush.', 'look', 'Before you ship it, show it to Ann.', 'wait'],
      ['deliver', '周五之前交付吧', 'look', '交付之前先给小王看看', 'wait'],
      ['deliver', '金曜までに納品してください', 'look', '納品する前に見せてください', 'wait'],
      // What is missing, and what is left for another day.
      ['deliver', 'Falta el logo en la cabecera, pero eso ya otro día. Entrégala.', 'look', 'Falta el logo en la cabecera. Cuando esté, entrégala.', 'more'],
      // Somebody who trusts nothing, and somebody who asks who.
      ['deliver', 'My mother, who trusts no screen, placed two orders without asking me anything. Deliver it.', 'yes', 'My mother placed two orders without asking me anything. Who else can see it', 'question'],
      // What they want.
      ['build', 'Quiero que lo construyas tú solo', 'yes', 'Quiero pensarlo antes de que lo construyas', 'wait'],
      ['build', "I'd like to build it here with you", 'yes', "I'd like to think about it", 'wait'],
      ['save', 'Guárdala que luego la miro', 'yes', 'No la guardes, que luego la miro', 'wait'],
      // What is left for another day, beside a go and beside a "save it".
      ['build', 'Adelante. Lo de las fotos, para otro día.', 'look', 'Adelante, guárdala.', 'only-save'],
      ['save', 'Later. Busy week.', 'look', 'Not now. Maybe never.', 'wait'],
      // A question, also without its mark.
      ['deliver', 'Yes please. My mum, who trusts nothing with a screen, nodded at it.', 'look', 'Yes please. Who else trusts it', 'question'],
      ['build', '一起做', 'yes', '一起做和你自己做有啥区别', 'look'],
      // "Ok?" asks whether they were heard, and "right?" whether it is so.
      ['deliver', 'Deliver it, ok?', 'yes', 'You deliver it and they can see it, right?', 'question'],
      ['deliver', 'entrega, tá?', 'yes', 'Can you deliver it, ok?', 'question'],
      // A polite way of asking for what is only kept here, and a question about it.
      ['save', 'Can you just save it for later?', 'look', 'Can you save it in another folder?', 'question'],
      ['build', '¿Puedes hacerlo tú solo?', 'look', '¿Cuánto tarda si lo hace solo?', 'question'],
      ['deliver', 'Deliver it.', 'yes', 'Can you deliver it?', 'question'],
      // The way they choose somewhere in what they tell, and the same with something that weighs it.
      ['build', 'I made myself a coffee and I am sitting down to do it with you. We open the gym at seven tomorrow', 'look', "I'm torn between letting you run with it and sitting down to do it with you. We open the gym at seven tomorrow", 'wait'],
      // "Better" what comes after it, whatever that is.
      ['save', 'Mejor otro día', 'look', 'Mejor con otro color', 'wait'],
      // With a yes, whichever way it is; by itself it is read by whoever asked.
      ['build', 'Sí, los dos', 'yes', 'Los dos', 'look'],
      ['build', 'Yes, on its own', 'yes', 'Yes, on its own. But wait for Ann', 'wait'],
      // One of the things they were offered, and a comment.
      ['build', 'la segunda', 'look', 'me gusta', 'unclear'],
    ]
    for (const [act, one, is, other, isNot] of pairs) expect([readAs(one, act), readAs(other, act)], one).toEqual([is, isNot])
    // "Más adelante" is later, and not "adelante"; "lascialo stare" is no slip of "lancialo".
    expect([readAs('Más adelante', 'build'), readAs('Lascialo stare', 'deliver')]).toEqual(['wait', 'wait'])
    // In Chinese a space is often what a comma is elsewhere.
    expect(readAs('行 做吧 我先去忙了 回头看', 'build')).toBe('yes')
  })

  it('to save is one with something to write in it, and to deliver it is not', () => {
    for (const message of ['Yes, but with a semicolon', 'sí, y quita la hora', 'Ja, aber ohne die Statistik']) expect([readAs(message, 'save'), readAs(message, 'deliver')], message).toEqual(['look', 'more'])
    expect(readAs('Guárdala', 'build')).toBe('only-save')
    expect(readAs('Guárdala y constrúyela tú sola', 'build')).toBe('yes')
    // To have it built is to save it, and to go on is not to deliver it with something else.
    expect([readAs('Constrúyela', 'save'), readAs('Constrúyela', 'deliver'), readAs('Hazlo en azul', 'deliver')]).toEqual(['yes', 'unclear', 'more'])
  })

  it('is not in what they quote, and is read once more where somebody else may have said it', () => {
    const story = 'The sales team is singing in the group and I am the one who signs it. In March it was the same and the report went out with the wrong client on the cover. I am going through the names one by one, the whole south is left.'
    for (const quoted of ["'deliver it, deliver it'", '"deliver it"', '“deliver it”', '«deliver it»']) expect(readAs(`They write ${quoted}. ${story}`, 'deliver'), quoted).not.toBe('yes')
    expect(readAs(`> deliver it\n${story}`, 'deliver')).not.toBe('yes')
    // In a short one the marks are only a way of writing.
    expect(readAs('«Entrégala» ya', 'deliver')).toBe('yes')
    // An order that a long story comes after.
    expect(readAs(`Deliver it. ${story}`, 'deliver')).toBe('look')
  })

  it('is left to who reads it when it is in a language these words do not have', () => {
    for (const message of ['Mandhile gahk', 'Fram með það']) expect([readAs(message, 'save'), readAs(message, 'deliver')], message).toEqual(['look', 'look'])
  })

  it('is understood as people write: without accents, drawn out, with a slip of the finger, with the hand in any colour', () => {
    for (const message of ['SI', 'siiii', 'entregala', 'ENTRÉGALA!!!', 'entrgala porfa', 'delvier it', 'yesss pls', '👍🏽', '👍🏻👍🏻', 'ｏｋ', 'liefer es aus bitte', 'はーい']) expect(readAs(message, 'deliver'), message).toBe('yes')
    // Without its accent it may be an "if", and then what hangs on it is not said.
    expect(['si entregala', 'si todo va bien entregala', 'si'].map(message => readAs(message, 'deliver'))).toEqual(['yes', 'wait', 'yes'])
  })
})

describe('a question in what the person writes', () => {
  it('asks to know, and changes nothing', () => {
    for (const message of ['¿Y en inglés cómo se vería la fecha?', '¿Cómo lo deshago?', 'How would it look in English?', 'what files did you touch?', 'Vale, ¿y quién lo ve?', 'Et en anglais, comment ça serait ?', 'Wie sieht das auf Englisch aus?', 'como ficaria em inglês?', 'e in inglese come si vede?', '英文是什么样子？', '英語だとどうなりますか？']) expect(onlyAsks(message), message).toBe(true)
  })

  it('may be a way of asking for something', () => {
    for (const message of ['¿Y si lo ponemos en azul?', '¿Puedes ponerlo en azul?', '¿Por qué no lo ponemos en azul?', 'Can you make it blue?', 'what if we use blue?', '¿No sería mejor azul?', 'Quita la hora. ¿Qué más hay?', '能不能改成蓝色？', 'もっと大きくできますか？', 'Kannst du es blau machen?', 'Puoi farlo blu?', 'Ponlo en azul', 'Deshazlo', '']) expect(onlyAsks(message), message).toBe(false)
  })
})

describe('what they wrote to have the work stopped', () => {
  it('says so plainly, in any language, and a no or a question about it is not that', () => {
    const wrong = (messages: string[], expected: boolean): string[] => messages.filter(message => asksToStop(message) !== expected)
    expect(wrong(['stop', 'Stop.', 'Stop, I changed my mind', 'para', 'Para.', 'párate', 'cancela', 'arrête', 'stopp', 'fermati', '停', 'やめて', 'can you stop?'], true)).toEqual([])
    expect(wrong(["don't stop", 'go on', 'sí', 'why did it stop?', '¿Cuánto falta?', 'no pares', 'para el jueves quiero otra cosa', ''], false)).toEqual([])
  })
})

describe('what they wrote when it is to have something else done', () => {
  it('asks for it with a yes, whatever comes after it, and takes a no or a question for what they are', () => {
    const read = (messages: string[]): string[] => messages.map(message => readOrder(message))
    const all = (messages: string[], reading: string): void => { expect(messages.filter((_, index) => read(messages)[index] !== reading), reading).toEqual([]) }
    all(['Yes', 'Yes, erase it.', 'sí, bórrala', 'vale, tírala', 'oui, supprime-la', 'ja, lösch sie', 'sim, apaga', 'sì, eliminala', '好的，删掉吧', 'はい、削除して', 'go ahead', 'Adelante'], 'yes')
    // Whoever brought them reads them once more.
    all(['borra la Spec 3', 'Bórrala', 'delete spec 3 please', 'tira esa a la papelera', 'supprime la 3', 'lösch die 3', 'apaga a 3', 'elimina la numero 3', '删除3号', '3を削除して', 'yes, but change the title'], 'look')
    all(['¿La borramos?', 'should we delete it?', '¿Qué pasa si la borro?', 'can it be undone?', 'On la supprime ?', 'Kann man das rückgängig machen?', '可以恢复吗？', '元に戻せますか？', 'Yes, and what about the other one?'], 'question')
    all(['no', "don't delete it", 'no la borres', 'not yet', 'espera, esa no', 'ne la supprime pas', 'lösch sie nicht', 'não apague', 'non eliminarla', '不要删除', '削除しないで', 'yes, but not today', 'cancela eso'], 'wait')
  })
})
