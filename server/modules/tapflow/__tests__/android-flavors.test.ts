import { describe, expect, it } from 'vitest'
import { flavorPropertiesFile, gradlePropertiesInitScript, productFlavors, propertiesKeyCount, readProductFlavors } from '../android-flavors'

const files = (map: Record<string, string>) => ({ read: (file: string) => map[file] ?? null, exists: (file: string) => file in map }) as never

describe('product flavors of a build script', () => {
  it('[spec:mobile-device-testing/one-android-variant-first] reads Kotlin DSL flavors with nested blocks and chooses the first by name', () => {
    const script = `android {
      signingConfigs { create("release") { } }
      flavorDimensions += "color"
      productFlavors {
        create("store") {
          dimension = "color"
          firebaseAppDistribution { appId = "1:2:android:3" }
        }
        create("storeStaging") {
          dimension = "color"
          if (project.hasProperty("devBuild")) { androidResources.localeFilters += "en" }
        }
        // create("old") { }
        create("system") { versionCode = 300; dimension = "color" }
        create("storeE2e") { dimension = "color"; matchingFallbacks += listOf("store") }
      }
    }`
    expect(productFlavors(script)).toEqual({ flavors: ['store', 'storeStaging', 'system', 'storeE2e'], chosen: 'store' })
  })

  it('reads Groovy flavors and prefers the default one', () => {
    const script = `android {
      flavorDimensions "tier"
      productFlavors {
        demo { dimension "tier" }
        prod {
          dimension "tier"
          isDefault true
        }
      }
    }`
    expect(productFlavors(script)).toEqual({ flavors: ['demo', 'prod'], chosen: 'prod' })
    expect(productFlavors('productFlavors { register("b") { isDefault = true }\n register("a") { } }')?.chosen).toBe('b')
    expect(productFlavors('productFlavors { create("b") { }\n create("a") { } }')?.chosen).toBe('a')
  })

  it('[spec:mobile-device-testing/one-android-variant-first] is null for what is not read plainly', () => {
    expect(productFlavors('android { }')).toBeNull()
    expect(productFlavors('productFlavors { create("only") { } }')).toBeNull()
    // Two dimensions: a variant names a flavor of each.
    expect(productFlavors('flavorDimensions += listOf("tier", "api")\nproductFlavors { create("demo") { dimension = "tier" }\n create("v21") { dimension = "api" } }')).toBeNull()
    expect(productFlavors('productFlavors { create("demo") { dimension = "tier" }\n create("v21") { dimension = "api" } }')).toBeNull()
    // Flavors made in a loop.
    expect(productFlavors('productFlavors { listOf("a", "b").forEach { create(it) { } } }')).toBeNull()
    expect(productFlavors('productFlavors { create("a") { }\n all { }\n create("b") { } }')).toBeNull()
    expect(productFlavors('productFlavors { create("a") { ')).toBeNull()
  })

  it('reads the module script, Kotlin first', () => {
    const groovy = 'productFlavors { a { }\n b { } }'
    expect(readProductFlavors(files({ 'android/app/build.gradle': groovy }), 'android', 'app')).toEqual({ flavors: ['a', 'b'], chosen: 'a' })
    expect(readProductFlavors(files({ 'app/build.gradle.kts': 'android { }', 'app/build.gradle': groovy }), '', 'app')).toBeNull()
    expect(readProductFlavors(files({}), '', 'app')).toBeNull()
  })
})

describe('a flavor properties file for the build', () => {
  it('[spec:mobile-device-testing/flavor-properties-reach-the-build] names the conventional file, counts keys without reading values, and writes a script that copies none', () => {
    expect(flavorPropertiesFile('', 'store')).toBe('properties/store.properties')
    expect(flavorPropertiesFile('android', 'demo')).toBe('android/properties/demo.properties')
    expect(propertiesKeyCount('# comment\n! other\n\nfacebook_app_id=123\n  api.host : https://x\nlong=a\\\n  b\nempty=\n')).toBe(4)
    expect(propertiesKeyCount('')).toBe(0)
    const script = gradlePropertiesInitScript("/Users/me/it's/properties/store.properties")
    expect(script).toContain("new File('/Users/me/it\\'s/properties/store.properties')")
    // A property the build already defines keeps its value.
    expect(script).toContain('if (!project.hasProperty(key as String)) project.ext.set(key as String, value)')
  })
})
