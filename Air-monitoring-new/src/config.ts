import type { ImmutableObject } from 'seamless-immutable'

export interface Config {
  cloudRasterUrl?: string
  apiBaseUrl?: string
  imageServerUrl?: string
  /**
   * Access control config managed by AccessSetting.tsx.
   * Runtime reads this via resolveWidgetAccess() from Access.tsx.
   *
   * To lock a group to a region: add a rule with field="region_soato",
   * operator="equal", value=<SOATO code>, and assign the Portal group.
   * Full access groups see all data with no region restrictions.
   * Users matching no rule are denied access entirely.
   */
  accessConfig?: any
  /**
   * @deprecated Не храните пароль портала в конфиге виджета (уйдёт в браузер).
   * Оверлеи на sgm используют токен EXB-сессии (IdentityManager / SessionManager).
   */
  overlayGisAuth?: {
    username?: string
  }
}

export type IMConfig = ImmutableObject<Config>
