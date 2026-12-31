/**
 * Static message catalogs of the v2 MCP surface (bundled: imported, never read from disk).
 *
 * One JSON file per language and area: `<lang>/<area>.json`, flat keys without the
 * area prefix; `t(lang, '<area>.<key>')` reads them. Each work package edits only its
 * own `en/<area>.json`; WP12 translates them into the other seven languages (imported here).
 * `<lang>/core.json` outside English holds the keys sourced from the app's own client
 * locales (sources.json), kept in sync by i18n.test.ts.
 */
import en_core from './en/core.json'
import en_overview from './en/overview.json'
import en_inbox from './en/inbox.json'
import en_wait from './en/wait.json'
import en_projects from './en/projects.json'
import en_cloud from './en/cloud.json'
import en_specs from './en/specs.json'
import en_missions from './en/missions.json'
import en_insights from './en/insights.json'
import en_settings from './en/settings.json'
import en_providers from './en/providers.json'
import en_integrations from './en/integrations.json'
import en_system from './en/system.json'
import es_core from './es/core.json'
import es_overview from './es/overview.json'
import es_inbox from './es/inbox.json'
import es_wait from './es/wait.json'
import es_projects from './es/projects.json'
import es_cloud from './es/cloud.json'
import es_specs from './es/specs.json'
import es_missions from './es/missions.json'
import es_insights from './es/insights.json'
import es_settings from './es/settings.json'
import es_providers from './es/providers.json'
import es_integrations from './es/integrations.json'
import es_system from './es/system.json'
import fr_core from './fr/core.json'
import fr_overview from './fr/overview.json'
import fr_inbox from './fr/inbox.json'
import fr_wait from './fr/wait.json'
import fr_projects from './fr/projects.json'
import fr_cloud from './fr/cloud.json'
import fr_specs from './fr/specs.json'
import fr_missions from './fr/missions.json'
import fr_insights from './fr/insights.json'
import fr_settings from './fr/settings.json'
import fr_providers from './fr/providers.json'
import fr_integrations from './fr/integrations.json'
import fr_system from './fr/system.json'
import de_core from './de/core.json'
import de_overview from './de/overview.json'
import de_inbox from './de/inbox.json'
import de_wait from './de/wait.json'
import de_projects from './de/projects.json'
import de_cloud from './de/cloud.json'
import de_specs from './de/specs.json'
import de_missions from './de/missions.json'
import de_insights from './de/insights.json'
import de_settings from './de/settings.json'
import de_providers from './de/providers.json'
import de_integrations from './de/integrations.json'
import de_system from './de/system.json'
import pt_core from './pt/core.json'
import pt_overview from './pt/overview.json'
import pt_inbox from './pt/inbox.json'
import pt_wait from './pt/wait.json'
import pt_projects from './pt/projects.json'
import pt_cloud from './pt/cloud.json'
import pt_specs from './pt/specs.json'
import pt_missions from './pt/missions.json'
import pt_insights from './pt/insights.json'
import pt_settings from './pt/settings.json'
import pt_providers from './pt/providers.json'
import pt_integrations from './pt/integrations.json'
import pt_system from './pt/system.json'
import it_core from './it/core.json'
import it_overview from './it/overview.json'
import it_inbox from './it/inbox.json'
import it_wait from './it/wait.json'
import it_projects from './it/projects.json'
import it_cloud from './it/cloud.json'
import it_specs from './it/specs.json'
import it_missions from './it/missions.json'
import it_insights from './it/insights.json'
import it_settings from './it/settings.json'
import it_providers from './it/providers.json'
import it_integrations from './it/integrations.json'
import it_system from './it/system.json'
import zh_core from './zh/core.json'
import zh_overview from './zh/overview.json'
import zh_inbox from './zh/inbox.json'
import zh_wait from './zh/wait.json'
import zh_projects from './zh/projects.json'
import zh_cloud from './zh/cloud.json'
import zh_specs from './zh/specs.json'
import zh_missions from './zh/missions.json'
import zh_insights from './zh/insights.json'
import zh_settings from './zh/settings.json'
import zh_providers from './zh/providers.json'
import zh_integrations from './zh/integrations.json'
import zh_system from './zh/system.json'
import ja_core from './ja/core.json'
import ja_overview from './ja/overview.json'
import ja_inbox from './ja/inbox.json'
import ja_wait from './ja/wait.json'
import ja_projects from './ja/projects.json'
import ja_cloud from './ja/cloud.json'
import ja_specs from './ja/specs.json'
import ja_missions from './ja/missions.json'
import ja_insights from './ja/insights.json'
import ja_settings from './ja/settings.json'
import ja_providers from './ja/providers.json'
import ja_integrations from './ja/integrations.json'
import ja_system from './ja/system.json'

export const I18N_AREAS = ['core', 'overview', 'inbox', 'wait', 'projects', 'cloud', 'specs', 'missions', 'insights', 'settings', 'providers', 'integrations', 'system'] as const
type I18nArea = (typeof I18N_AREAS)[number]

type Messages = Record<string, string>

export const CATALOGS: Record<string, Partial<Record<I18nArea, Messages>>> = {
  en: { core: en_core, overview: en_overview, inbox: en_inbox, wait: en_wait, projects: en_projects, cloud: en_cloud, specs: en_specs, missions: en_missions, insights: en_insights, settings: en_settings, providers: en_providers, integrations: en_integrations, system: en_system },
  es: { core: es_core, overview: es_overview, inbox: es_inbox, wait: es_wait, projects: es_projects, cloud: es_cloud, specs: es_specs, missions: es_missions, insights: es_insights, settings: es_settings, providers: es_providers, integrations: es_integrations, system: es_system },
  fr: { core: fr_core, overview: fr_overview, inbox: fr_inbox, wait: fr_wait, projects: fr_projects, cloud: fr_cloud, specs: fr_specs, missions: fr_missions, insights: fr_insights, settings: fr_settings, providers: fr_providers, integrations: fr_integrations, system: fr_system },
  de: { core: de_core, overview: de_overview, inbox: de_inbox, wait: de_wait, projects: de_projects, cloud: de_cloud, specs: de_specs, missions: de_missions, insights: de_insights, settings: de_settings, providers: de_providers, integrations: de_integrations, system: de_system },
  pt: { core: pt_core, overview: pt_overview, inbox: pt_inbox, wait: pt_wait, projects: pt_projects, cloud: pt_cloud, specs: pt_specs, missions: pt_missions, insights: pt_insights, settings: pt_settings, providers: pt_providers, integrations: pt_integrations, system: pt_system },
  it: { core: it_core, overview: it_overview, inbox: it_inbox, wait: it_wait, projects: it_projects, cloud: it_cloud, specs: it_specs, missions: it_missions, insights: it_insights, settings: it_settings, providers: it_providers, integrations: it_integrations, system: it_system },
  zh: { core: zh_core, overview: zh_overview, inbox: zh_inbox, wait: zh_wait, projects: zh_projects, cloud: zh_cloud, specs: zh_specs, missions: zh_missions, insights: zh_insights, settings: zh_settings, providers: zh_providers, integrations: zh_integrations, system: zh_system },
  ja: { core: ja_core, overview: ja_overview, inbox: ja_inbox, wait: ja_wait, projects: ja_projects, cloud: ja_cloud, specs: ja_specs, missions: ja_missions, insights: ja_insights, settings: ja_settings, providers: ja_providers, integrations: ja_integrations, system: ja_system },
}
