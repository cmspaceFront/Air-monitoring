import { getAppStore } from 'jimu-core';
import { loadArcGISJSAPIModules } from 'jimu-arcgis';

export interface PortalUserGroup {
  id: string;
  title?: string;
}

export interface PortalAccessUser {
  username: string;
  fullName?: string;
  groups: PortalUserGroup[];
}

type EsriRequestFn = (
  url: string,
  opts?: { query?: Record<string, any>; responseType?: string }
) => Promise<{ data: any }>;

const getCurrentPortalUrl = (): string => {
  const state = getAppStore().getState() as any;
  return state?.portalUrl || state?.appContext?.portalUrl || '';
};

const getUserFromStore = (): PortalAccessUser | null => {
  const state = getAppStore().getState() as any;
  const user = state?.user || state?.appContext?.user;
  if (!user?.username) return null;

  const rawGroups = Array.isArray(user.groups) ? user.groups : [];
  return {
    username: String(user.username),
    fullName: user.fullName,
    groups: rawGroups
      .map((g: any) => ({
        id: String(g.id || g.groupId || ''),
        title: g.title ? String(g.title) : undefined,
      }))
      .filter((g: PortalUserGroup) => Boolean(g.id)),
  };
};

export const getCurrentPortalUserWithGroups = async (): Promise<PortalAccessUser | null> => {
  const storeUser = getUserFromStore();
  const portalUrl = getCurrentPortalUrl();

  if (!storeUser?.username) return storeUser;
  if (!portalUrl) return storeUser;

  try {
    const [esriRequest] = (await loadArcGISJSAPIModules(['esri/request'])) as [EsriRequestFn];
    const url = `${portalUrl}/sharing/rest/community/users/${encodeURIComponent(storeUser.username)}`;
    const resp = await esriRequest(url, { query: { f: 'json' }, responseType: 'json' });
    const data = resp.data || {};
    const rawGroups = Array.isArray(data.groups) ? data.groups : storeUser.groups;

    return {
      username: String(data.username || storeUser.username),
      fullName: data.fullName || storeUser.fullName,
      groups: rawGroups
        .map((g: any) => ({
          id: String(g.id || g.groupId || ''),
          title: g.title ? String(g.title) : undefined,
        }))
        .filter((g: PortalUserGroup) => Boolean(g.id)),
    };
  } catch {
    return storeUser;
  }
};
