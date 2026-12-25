# desktop-web-demo Specification

## Purpose
Define the web demo: Specrails Desktop itself, built with a stand-in for its server, that the website frames in its landing page and in the Learn films. It exists so that what people see before installing is the app they install.

## Requirements
### Requirement: The demo is the app
The demo build (`npm run build:demo --prefix client`) SHALL mount the application's own `App` and its own rules for Specs, chains and the mobile gateway. Only the server's answers MUST be replaced, by an in-memory world (`client/src/demo-mode/world`). No demo code SHALL reach the production client.

#### Scenario: A change that the Spec rules refuse
- **WHEN** a visitor tries to save an Intent that is not settled
- **THEN** the demo refuses it with the same code and words as the real server

### Requirement: Whatever a visitor presses does something
Every screen the app can open in the demo SHALL have its answer, and what the visitor changes SHALL be told alike by every screen that shows it, the phone's included. What the demo does not do SHALL be refused with a sentence in the language of the page, and SHALL leave the app as it was. A part that the app can be built without, such as its own browser, SHALL NOT be offered when a page cannot do it.

#### Scenario: Something that only a computer can do
- **WHEN** a visitor asks for what needs a real computer, such as creating the sample project
- **THEN** the app says that this is a demo and that this part is not in it, and goes on working

#### Scenario: A Spec that no scene tells how to build
- **WHEN** a visitor builds a Spec of their own, or any card of a board
- **THEN** its agent meets its criteria one by one, and delivers it in the repository of its project

### Requirement: Analytics count what the Specs say
What a scene has spent on a Spec SHALL be the amount its own panel shows, between its start and its delivery. A Spec that was never built SHALL have cost nothing.

#### Scenario: A delivered Spec
- **WHEN** a visitor reads what a delivered Spec used, and then looks for it in Analytics
- **THEN** both say the same amount

### Requirement: A page asks for a scene, a language and a theme
The demo SHALL open the scene named by `?scene=`, in the language of `?lang=` and the theme of `?theme=`, and SHALL open its first scene when the page names none that it knows. Every scene SHALL tell the same story in every language of the app. The build SHALL leave the names of its scenes in `scenes.json`, at its root, taken from the list the app opens them from, so that a page offers only the ones that version has.

#### Scenario: A scene in another language
- **WHEN** a page opens `demo.html?scene=rails&lang=ja`
- **THEN** the app and everything its people and agents wrote are in Japanese

#### Scenario: A scene that is newer than the release
- **WHEN** a page shows the demo of a release from before a scene was made
- **THEN** its `scenes.json` does not name that scene, and the page does not offer it

### Requirement: The Cloud scene is one of a person's two computers
The `cloud` scene SHALL open the app on one of the two computers of a person who has their phone let in too, with a cloud profile open and a project in it. The other computer SHALL be part of the world: what it builds goes on by itself, and what it is asked for from here begins, goes on and ends there, by the rules of the real server. What only an account could do SHALL be refused in the demo's own words, as a note and not as a failure. In every other scene the cloud SHALL be switched off.

#### Scenario: A Spec launched on the other computer
- **WHEN** a visitor launches a saved Spec and chooses the other computer
- **THEN** that computer takes it and builds it, and the board, the rails and the Spec show how it goes there

#### Scenario: A mission begun on the other computer
- **WHEN** a visitor presses "Continue here" in a mission that the other computer has
- **THEN** they are told what comes with it, and once they confirm both the mission and its Spec are on this one

#### Scenario: A message for an agent at work on the other computer
- **WHEN** a visitor writes to its agent from its mission, without going on here
- **THEN** the order is done at once, and the agent hears them at its next pause, answers, and goes on from where it was

#### Scenario: What both computers have spent
- **WHEN** a visitor opens Analytics, of the project or of the whole app
- **THEN** the totals have what the other computer has spent too, told apart by computer, and the limits say that they count only what this one spends

#### Scenario: A phone beside this scene
- **WHEN** a page shows a phone beside the window
- **THEN** the phone says which Specs and missions the other computer has, and can go on with them on this one

#### Scenario: What needs an account
- **WHEN** a visitor signs out, deletes the account or asks for a recovery code
- **THEN** the demo says that there is no account behind it, and nothing changes

### Requirement: Demos do not touch each other or the visitor's browser
Each demo SHALL keep what the app stores in its own memory, and SHALL send nothing outside the page.

#### Scenario: Two demos in the same page
- **WHEN** a page frames two demos with different scenes
- **THEN** each one opens on its own first screen, whichever loads first

### Requirement: A page may open a scene on one of its missions
The demo SHALL open on the mission named by `?mission=` when the scene has it, and on the scene's own first screen when it has not.

#### Scenario: The computer beside a phone
- **WHEN** a page opens `demo.html?scene=companion&mission=demo-mission-55`
- **THEN** the app shows that mission, waiting for its answer

### Requirement: The page knows whether its scene is there
The demo SHALL tell the page around it when the scene is drawn, and when a screen that the app opens did not come over the network, so that the page can offer to start again.

#### Scenario: The connection is lost
- **WHEN** a visitor opens a screen whose files do not arrive
- **THEN** the page hears of it, instead of showing the window of an app that is no longer there

### Requirement: Every release carries the demo
Each Desktop release SHALL attach the demo build and its checksum, after every scene has been opened in a browser and a phone beside it has been answered.

#### Scenario: A scene that does not open
- **WHEN** a scene of the build does not draw the app, or the phone is not told the projects
- **THEN** the release does not publish
