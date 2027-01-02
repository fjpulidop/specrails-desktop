# Cloud profiles: who trusts whom

What the design of [cloud profiles](../../server/modules/cloud-profiles/README.md) assumes, what it defends against and
what it does not. A change there that breaks a sentence of this page is a change of design, not a detail.

## Who trusts whom

| Who | Is trusted to | Is never able to |
| --- | --- | --- |
| **The server** | Be there. It can withhold, delay and count | Read a Spec, a name, an order or a setting; make something happen on a computer; pass for one |
| **A computer of the account** | Read and write what the profiles hold | Have something done on another one, unless the person switched that on there |
| **A phone of the account** | Read the profiles, and ask for what the computers that accept it allow | Write a record, let anybody in or out, change keys, accept a command, delete |
| **A phone paired with this computer** | Use what this computer shows it, build here what another one had, go on here with a mission | Ask another computer for something, let anybody in or out, change keys, take something out of the cloud |
| **A computer or phone that was removed** | Nothing | Open what is written after, or be believed |
| **An agent** | Work in its checkout; read, create and name profiles | Send an order, let anybody in or out, change or read the keys of this computer |
| **An order** | Have done what its word of a closed list says | Ask for anything of the profiles themselves, or be taken for the person being here |
| **A web page** | Nothing | Reach the local API, also from another port of this computer |

Another program of the same person on the same computer is no boundary: it can read what the person can.

## What holds it

- **Letters.** A computer or a phone is trusted because the person read the same letters on both screens, on the computer
  that trusts it. The server passes the public keys around and is not believed; neither is another computer that says it
  knows somebody. The letters cover both keys, the account and whether it is a phone.
- **Sealing.** Every record is sealed with the profile's key and tied to its place and revision. From the second version of
  the key there is another secret only computers have, which marks who may write: what a phone could forge has no such mark.
- **Changing the keys.** Removing a computer or a phone gives every profile new keys in one step, sealed only for who
  remains. Records of before are sealed again only by a computer that has the same content in its own copy, so nothing the
  removed one knew can bring in something new. The recovery code goes too. Before any of that, what this computer accepted from it
  is taken back, so it asks for nothing more here even if the rest fails.
- **Orders.** A closed list of what Specrails can do, never a command, a path, a tool or a setting. Each one is sealed for one
  computer, expires, is taken once and written down before it runs. It says what the sender saw: if that has changed, it is
  refused. The person says at the computer that runs it whom it accepts them from, one by one, computers and phones, all switched
  off at first: letting a phone in is another yes. From then on what they write in a mission from there is theirs as much as what they write here,
  also as the yes to something the agent asks before doing it: the lock of the phone is what protects it. How many it takes is bounded by the hour; what stops something is never held
  back by that, and has a bound of its own by the minute.
- **Notices to a phone.** They go from the computer straight to the company that delivers them for that browser, sealed for the phone: the company sees that
  one comes from Specrails, from which address, to which phone, when and which ones are about the same, not what they say, and the server of the cloud sees none.
  A computer sends only to a phone whose letters were compared on it, only to the hosts of those companies, with a pass that the phone signs for each day. When it has
  slept, or the server does not answer, it asks again who is in the account before it tells anything. Tapping one opens a screen and does nothing else.
- **Commands.** A check or a proof written on another computer does not run here until it is accepted here. Launching from
  this computer shows them and accepts them; a phone never can.
- **Who asks.** The app's own calls to its API say who acts with a secret of the process that is never written or given to an
  agent. Each route of `/api/cloud` names its callers, and refuses the others with where it is done:

  | Callers | What |
  | --- | --- |
  | The window of this computer | Whom it accepts orders from |
  | Also the person's own MCP client here, which asks them first | Signing out, letters, letting in and removing a computer or a phone, keys, the recovery code, deleting a profile, deleting the whole account (with the GitHub name typed), taking a project out of the cloud, orders |
  | The same client, without asking | Signing in (the person does it in the browser), taking an order back, which phones this computer sends notices to, and a test of them: one every ten seconds for each phone, whoever asks for it |
  | Also their paired phone | Putting a project in a profile, opening it or leaving it, settling a clash, going on with a mission here |
  | Also the agent of a mission | Reading, syncing, creating and naming profiles, naming a computer, taking a build over (its tool asks the person first) |
  | An order, or the app by itself | Nothing |

  The paired phone's own list is shorter still: of all this its tools only read, sync, take a build over and go on with a mission.
- **What arrives is data.** Shapes and sizes are checked before the disk and the database, and a record that does not open or
  is not what it should be is put aside and told, without stopping the rest.

## What it does not defend against

- A computer that is in the account and has been taken over reads everything in the profiles, and can order what the
  computers that accept orders from it allow. The cure is removing it, which changes the keys.
- What a removed computer or phone had downloaded stays with it.
- A computer that was removed could still send notices to a phone that took them from it, until the person opens Companion on that phone. The app says so
  before it removes one.
  - By itself, for up to a day: then the pass it had is over. With the help of whoever runs the server, which has all the passes that the phone left, for up to
    about six weeks, and for longer if the server also hides from the phone that it was removed: then each opening leaves more. Turning that computer off in the
    notices of the phone ends it whatever the server does.
  - What it sent in time may appear later, on a phone that was off: who sends one says how long the company keeps it (this app, twelve hours).
  - It could put one of its own in the place of another that is on the screen, because every computer knows how they are marked. Not in the place of the one that
    tells of its removal: nobody else knows its mark.
- Deleting the account takes away what the cloud keeps, not what is on each computer. The daily copies of the server take up to about five weeks to
  forget it: until then it is there, sealed as it was.
- Removing a phone from the account does not end its direct pairings, one in each computer it was paired with. The app says so, offers to
  end the ones of the computer where it is removed, and sends to Settings ▸ Mobile of the others, which
  lists them also while mobile access is off: turning it off ends no pairing. No agent of the app shows a pairing code, lets a
  phone in or touches the list of them: that is done in Settings ▸ Mobile, or by the person's own MCP client with their yes in
  its dialog. It is a guard rail ([agent policy](agent-policy-and-continuity.md)), not a wall: whoever has a phone that is still paired can
  have code written and run here. Removing the phone is what ends it, and the list then says whether there is one too many.
- The server can hide something new, or keep it for later. It shows as a computer that has not been in step for a while.
- It sees how much is written, when, by whom, and which computer orders which. Also which phones take notices from which computers, and when they renew it. Each
  computer keeps in the sealed record of itself how the last one to each phone went, and when the first of that day that went so was sent: the server can guess that
  moment by its changes, and the other phones of the account can read it. Before telling a phone something a computer may ask once more who is in the account, to
  know whether the app is open there. A server that says that it always is keeps the notices back, as it could already by not handing over what they go with.
- With a phone let in, whoever serves its web app is trusted as well, and a script that once ran in that page is a stolen
  phone. That is why it has an address of its own, runs nothing from other places and can be removed from any computer.
- Rules, instructions and the text of a Spec written on another computer are read by the agents here, as if they came by Git.

## Before changing it

Tests of each sentence live next to the code, in `server/modules/cloud-profiles`, and
[cloud-profiles-callers.test.ts](../../server/cloud-profiles-callers.test.ts) walks every route with every caller: a new one
fails there until somebody decides who may use it. A new kind of order or a new document needs its own: hostile content,
a server that lies, the same thing twice, a stop in the middle, and an older version on the other computer.
