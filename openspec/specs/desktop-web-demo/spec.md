# desktop-web-demo Specification

## Purpose
Define the web demo: Specrails Desktop itself, built with a stand-in for its server, that the website frames in its landing page and in the Learn films. It exists so that what people see before installing is the app they install.

## Requirements
### Requirement: The demo is the app
The demo build (`npm run build:demo --prefix client`) SHALL mount the application's own `App` and its own rules for Specs, chains and the mobile gateway. Only the server's answers MUST be replaced, by an in-memory world (`client/src/demo-mode/world`). No demo code SHALL reach the production client.

#### Scenario: A change that the Spec rules refuse
- **WHEN** a visitor tries to save an Intent that is not settled
- **THEN** the demo refuses it with the same code and words as the real server

### Requirement: A page asks for a scene, a language and a theme
The demo SHALL open the scene named by `?scene=`, in the language of `?lang=` and the theme of `?theme=`, and SHALL open its first scene when the page names none that it knows. Every scene SHALL tell the same story in every language of the app.

#### Scenario: A scene in another language
- **WHEN** a page opens `demo.html?scene=rails&lang=ja`
- **THEN** the app and everything its people and agents wrote are in Japanese

### Requirement: Demos do not touch each other or the visitor's browser
Each demo SHALL keep what the app stores in its own memory, and SHALL send nothing outside the page.

#### Scenario: Two demos in the same page
- **WHEN** a page frames two demos with different scenes
- **THEN** each one opens on its own first screen, whichever loads first

### Requirement: Every release carries the demo
Each Desktop release SHALL attach the demo build and its checksum, after every scene has been opened in a browser.

#### Scenario: A scene that does not open
- **WHEN** a scene of the build does not draw the app
- **THEN** the release does not publish
