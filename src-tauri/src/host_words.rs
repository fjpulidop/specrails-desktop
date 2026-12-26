//! What the host says by itself when no window can say it: in the language the app was last in or, the first time, in
//! the system's. The words are the window's own (`diagnostics.json` in its locales), so each one is written once.

use std::path::Path;

/// The languages of the app (`LANGUAGE_IDS` in client/src/lib/i18n.ts). English first: it is what there is for any other.
const WORDS: [(&str, &str); 8] = [
    ("en", include_str!("../../client/src/locales/en/diagnostics.json")),
    ("es", include_str!("../../client/src/locales/es/diagnostics.json")),
    ("fr", include_str!("../../client/src/locales/fr/diagnostics.json")),
    ("de", include_str!("../../client/src/locales/de/diagnostics.json")),
    ("pt", include_str!("../../client/src/locales/pt/diagnostics.json")),
    ("it", include_str!("../../client/src/locales/it/diagnostics.json")),
    ("zh", include_str!("../../client/src/locales/zh/diagnostics.json")),
    ("ja", include_str!("../../client/src/locales/ja/diagnostics.json")),
];
const KEPT_IN: &str = "language";

/// The language of the app that a tag names (`pt-BR`, `zh_Hans_CN`, `fr_FR.UTF-8`).
fn known(tag: &str) -> Option<&'static str> {
    let base = tag.trim().split(['-', '_', '.']).next().unwrap_or_default();
    WORDS.iter().map(|(language, _)| *language).find(|language| language.eq_ignore_ascii_case(base))
}

/// Keep the language of the app for the next start of the host, which asks nobody.
pub fn keep_language(folder: &Path, tag: &str) -> std::io::Result<()> {
    let file = folder.join(KEPT_IN);
    let Some(language) = known(tag) else { return Ok(()) };
    if std::fs::read_to_string(&file).is_ok_and(|kept| kept == language) {
        return Ok(());
    }
    std::fs::create_dir_all(folder)?;
    std::fs::write(file, language)
}

/// The languages of the system, the one they prefer first.
#[cfg(target_os = "macos")]
fn system_languages() -> Vec<String> {
    objc2_foundation::NSLocale::preferredLanguages().iter().map(|tag| tag.to_string()).collect()
}
#[cfg(windows)]
fn system_languages() -> Vec<String> {
    // LOCALE_NAME_MAX_LENGTH. What it gives back counts the zero at the end.
    let mut name = [0u16; 85];
    let length = unsafe { windows::Win32::Globalization::GetUserDefaultLocaleName(&mut name) };
    usize::try_from(length).ok().filter(|length| *length > 1).map(|length| String::from_utf16_lossy(&name[..length - 1])).into_iter().collect()
}
#[cfg(not(any(target_os = "macos", windows)))]
fn system_languages() -> Vec<String> {
    ["LC_ALL", "LC_MESSAGES", "LANG"].into_iter().filter_map(|name| std::env::var(name).ok()).collect()
}

fn language(folder: Option<&Path>, system: impl FnOnce() -> Vec<String>) -> &'static str {
    folder
        .and_then(|folder| std::fs::read_to_string(folder.join(KEPT_IN)).ok())
        .and_then(|kept| known(&kept))
        .or_else(|| system().iter().find_map(|tag| known(tag)))
        .unwrap_or(WORDS[0].0)
}

pub struct HostWords(serde_json::Value);

impl HostWords {
    /// `folder`: where `keep_language` keeps it.
    pub fn now(folder: Option<&Path>) -> Self { Self::of(language(folder, system_languages)) }

    fn of(language: &str) -> Self {
        let words = WORDS.iter().find(|(id, _)| *id == language).map_or(WORDS[0].1, |(_, words)| words);
        Self(serde_json::from_str(words).unwrap_or_default())
    }

    /// The text at `/startDialog/portTaken/title`, with each value in the place that its name has between double braces.
    pub fn say(&self, at: &str, values: &[(&str, &str)]) -> String {
        let text = self.0.pointer(at).and_then(|text| text.as_str()).unwrap_or(at);
        values.iter().fold(text.to_string(), |text, (name, value)| text.replace(&format!("{{{{{name}}}}}"), value))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn languages(tags: &[&str]) -> impl FnOnce() -> Vec<String> {
        let tags: Vec<String> = tags.iter().map(|tag| tag.to_string()).collect();
        move || tags
    }

    #[test]
    fn every_language_has_what_the_host_says_with_the_same_places() {
        let places: [(&str, &[&str]); 7] = [
            ("/startDialog/portTaken/title", &["port"]),
            ("/startDialog/portTaken/message", &["port"]),
            ("/startDialog/portTaken/development", &["port"]),
            ("/startDialog/notStarted/title", &[]),
            ("/startDialog/restartDelayed/title", &[]),
            ("/startDialog/restartDelayed/message", &["port"]),
            ("/stoppedDialog/failed", &["error", "logs"]),
        ];
        for (language, _) in WORDS {
            for (at, names) in places {
                let values: Vec<(&str, &str)> = names.iter().map(|name| (*name, "<here>")).collect();
                let said = HostWords::of(language).say(at, &values);
                assert_ne!(said, at, "{language} has no {at}");
                assert!(said.matches("<here>").count() >= names.len() && !said.contains("{{"), "{language} {at}: {said}");
            }
        }
        assert_eq!(HostWords::of("es").say("/startDialog/portTaken/title", &[("port", "4200")]), "El puerto 4200 está en uso");
    }

    #[test]
    fn speaks_the_language_the_app_was_in_then_the_systems_then_english() {
        let folder = std::env::temp_dir().join(format!("specrails-host-words-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&folder);
        assert_eq!(language(Some(&folder), languages(&["ca-ES", "pt_BR.UTF-8", "fr"])), "pt");
        assert_eq!(language(None, languages(&["zh-Hans-CN"])), "zh");
        assert_eq!(language(Some(&folder), languages(&["ca-ES"])), "en");

        keep_language(&folder, "de").unwrap();
        assert_eq!(language(Some(&folder), languages(&["fr"])), "de");
        // One that the app does not have changes nothing, and a file that says nothing counts as none.
        keep_language(&folder, "xx").unwrap();
        assert_eq!(language(Some(&folder), languages(&["fr"])), "de");
        std::fs::write(folder.join(KEPT_IN), "").unwrap();
        assert_eq!(language(Some(&folder), languages(&["fr"])), "fr");
        let _ = std::fs::remove_dir_all(&folder);
    }

    #[test]
    fn asks_the_system_for_its_languages() {
        // Nothing to compare with: it must answer, and with tags.
        assert!(system_languages().iter().all(|tag| !tag.is_empty() && !tag.contains(char::from(0))));
    }
}
