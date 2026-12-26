import { describe, expect, it } from 'vitest'
import { onlyAsks, readAs, readOrder, type Reading, type YesTo } from './person-yes'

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
    'Which files did you touch?', 'can everybody see it', 'Can you deliver it?', 'Looks great! What did you change?', 'Not sure we should ship this.', 'If the tests pass, ship it.', 'Ship it tomorrow.', "Don't ship it yet", 'My boss said ship it.', 'Looks good.', 'Great, thanks a lot!', 'the build looks good', 'thanks for building it so fast', 'save it', 'Looks good, just fix the typo', 'Yes, but with a semicolon.', 'Go on, but move the button to the left',
    '¿Qué archivos has tocado?', 'que archivos has tocado', '¿La entrego yo?', 'Entrégala cuando Marta diga que sí.', 'Si todo está bien entrégala.', 'No sé si entregarla.', 'no la entregues', 'Me encanta el color', 'Constrúyela', 'Sí, pero cambia el título', 'Entrégala, y cambia el título', 'Mejor la entregamos mañana', 'espera que la mire', 'sí, sí, entrégala así, con las fotos al revés 🙃',
    'Tu peux me dire ce que tu as changé', 'Si tout est bon, livre-la.', 'Ne livre pas encore.', 'Livre-la demain.',
    'liefer es noch nicht aus', 'Kannst du es ausliefern?', 'Wenn alles passt, liefer es aus.', 'Liefer es morgen aus.',
    'Não entrega ainda.', 'Meu chefe disse pra entregar.', 'entrega só quando a Ana aprovar', 'O botão ficou bom',
    'Non consegnare ancora.', 'Consegna domani.', 'Puoi consegnarlo?', 'Se è tutto a posto, consegna.',
    '先别交付', '可以交付吗？', '明天再交付吧', '老板说可以交付',
    'まだ納品しないでください', '納品してもらえますか？', '明日納品してください', '問題なければ納品してください。',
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
