## ADDED Requirements

### Requirement: One Android variant first
When an Android module has not been built by Test in Mobile Device yet and its build script declares product flavors of one dimension, Specrails SHALL assemble one debug variant (the default flavor, else the first by name) instead of every variant. When the flavors are not read plainly or Gradle does not know the chosen variant, the build SHALL assemble every variant, and a build that reaches the step limit SHALL say which variants it was building.

#### Scenario: Flavors declared
- **WHEN** the module's build script declares the flavors `prod` and `demo` in one dimension and no build was made yet
- **THEN** the build runs `assembleDemoDebug` and says it builds that flavor only

#### Scenario: Flavors not read
- **WHEN** the build script declares flavors of several dimensions, or in a loop
- **THEN** the build runs `assembleDebug` as before

#### Scenario: Unknown variant
- **WHEN** Gradle does not know the chosen variant
- **THEN** the build runs again for every variant

#### Scenario: Step limit
- **WHEN** the build of every variant reaches the step limit
- **THEN** the failure names the flavors that were being built

### Requirement: No model choice for a stopped build
The failure analysis of a Test in Mobile Device run whose build stopped SHALL NOT offer changing the agent model, because no model takes part in the build.

#### Scenario: Build timed out
- **WHEN** the analysis of a mobile test run that failed in its build lists the ways to go on
- **THEN** "Change the agent model settings" is not among them
