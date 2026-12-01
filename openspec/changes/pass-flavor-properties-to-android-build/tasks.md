## 1. Setting

- [x] 1.1 `mobileGradleProperties` in the project settings domain and SQLite adapter, with tests

## 2. Build

- [x] 2.1 `gradlePropertiesInitScript`, `flavorPropertiesFile`, `propertiesKeyCount` in `android-flavors.ts`, with tests
- [x] 2.2 Builder: choose the file by the setting, write the init script, log the file and key count, refuse a missing named file; tests
- [x] 2.3 Handlers read the setting per run; `GET …/mobile-test/gradle-properties`

## 3. Client

- [x] 3.1 `ProjectMobileGradlePropertiesSection` in the project settings (Environment), settings registry, 8 locales; tests

## 4. Docs and checks

- [x] 4.1 Tapflow and project-settings READMEs, boundary manifests, source map
- [x] 4.2 Typecheck, server and client tests, architecture audit, the generated init script tried on a real project
