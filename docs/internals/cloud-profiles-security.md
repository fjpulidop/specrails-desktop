# Cloud profiles: who trusts whom

What the design of [cloud profiles](../../server/modules/cloud-profiles/README.md) assumes, what it defends against and
what it does not. A change there that breaks a sentence of this page is a change of design, not a detail.

## Who trusts whom

| Who | Is trusted to | Is never able to |
| --- | --- | --- |
| **The server** | Be there. It can withhold, delay and count | Read a Spec, a name, an order or a setting; make something happen on a computer; pass for one |
| **A computer of the account** | Read and write what the profiles hold | Run something on another one, unless the person switched that on there |
| **A phone** | Read the profiles and send orders | Write a record, let anybody in, change keys, accept a command, delete |
| **A computer or phone that was removed** | Nothing | Open what is written after, or be believed |
| **An agent** | Work in its checkout | Send an order, let anybody in, read the keys of this computer |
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
  removed one knew can bring in something new. The recovery code goes too.
- **Orders.** A closed list of what Specrails can do, never a command, a path, a tool or a setting. Each one is sealed for one
  computer, expires, is taken once and written down before it runs. It says what the sender saw: if that has changed, it is
  refused. The computer that runs it decides from whom it accepts them, one by one, all switched off at first.
- **Commands.** A check or a proof written on another computer does not run here until it is accepted here. Launching from
  this computer shows them and accepts them; a phone never can.
- **Who asks.** The app's own calls to its API say who acts with a secret of the process that is never written or given to an
  agent. What only the person may do refuses everybody else.
- **What arrives is data.** Shapes and sizes are checked before the disk and the database, and a record that does not open or
  is not what it should be is put aside and told, without stopping the rest.

## What it does not defend against

- A computer that is in the account and has been taken over reads everything in the profiles, and can order what the
  computers that accept orders from it allow. The cure is removing it, which changes the keys.
- What a removed computer or phone had downloaded stays with it.
- The server can hide something new, or keep it for later. It shows as a computer that has not been in step for a while.
- It sees how much is written, when, by whom, and which computer orders which.
- With a phone let in, whoever serves its web app is trusted as well, and a script that once ran in that page is a stolen
  phone. That is why it has an address of its own, runs nothing from other places and can be removed from any computer.
- Rules, instructions and the text of a Spec written on another computer are read by the agents here, as if they came by Git.

## Before changing it

Tests of each sentence live next to the code, in `server/modules/cloud-profiles`. A new kind of order, a new route a marked
caller may use, or a new document needs its own: hostile content, a server that lies, the same thing twice, a stop in the
middle, and an older version on the other computer.
