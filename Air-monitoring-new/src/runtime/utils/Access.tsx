import { React, getAppStore } from "jimu-core";
import { loadArcGISJSAPIModules } from "jimu-arcgis";

export type RuleOperator =
    | "equal"
    | "range"
    | "include"
    | "like"
    | "before"
    | "after";
export type AccessFieldType =
    | "string"
    | "number"
    | "date"
    | "boolean"
    | "guid"
    | "geometry";

export type AccessRule = {
    id: string;
    operator: RuleOperator;
    isNot?: boolean;
    value?: string;
    from?: string;
    to?: string;
    values?: string[];
    groups: string[];
};

export type AccessFieldRule = {
    id: string;
    title: string;
    field: string;
    fieldType?: AccessFieldType;
    rules: AccessRule[];
};

export type AccessConfig = {
    fullAccessGroups: string[];
    rules: AccessFieldRule[];
};

export type PortalUserGroup = {
    id: string;
    title?: string;
};

export type PortalAccessUser = {
    username: string;
    fullName?: string;
    groups: PortalUserGroup[];
};

export type RuntimeAccessFieldInfo = {
    field: string;
    title: string;
    fieldType?: AccessFieldType;
    equal: string[];
    include: string[];
    range: Array<{ from: string; to: string }>;
    like: string[];
    before: string[];
    after: string[];
    notRules: string[];
    whereParts: string[];
};

export type RuntimeGroupWhere = {
    id: string;
    title?: string;
    where: string;
};

export type AccessStatus =
    | "loading"
    | "no_rules"
    | "no_user"
    | "no_access"
    | "full_access"
    | "rule_access"
    | "error";

export type RuntimeAccessResult = {
    /**
     * Готовый статус для if/else в Widget.
     * loading используется только в hook/context, resolveWidgetAccess его не возвращает.
     */
    status: AccessStatus;
    /** true, если доступ реально разрешён: full_access или rule_access. */
    canAccess: boolean;
    /** Текст ошибки, если status === "error". */
    errorMessage?: string;
    user: PortalAccessUser | null;
    hasAnyAccessRule: boolean;
    hasUserMatchedAccess: boolean;
    userGroupIds: string[];
    userGroups: PortalUserGroup[];
    isFullAccess: boolean;
    fullAccessMatchedGroups: RuntimeGroupWhere[];
    ruleAccessMatchedGroups: RuntimeGroupWhere[];
    whereAccess: string;
    defaultWhere: string;
    /**
     * Минимальный объект доступа:
     * ключ = название поля, значение = одно доступное значение или массив значений.
     * Для full access возвращается пустой объект, потому что ограничений нет.
     */
    accessValues: Record<string, string | string[]>;
    accessKeys: Record<string, RuntimeAccessFieldInfo>;
    debugWhereText: string;
};

type EsriRequestFunction = (
    url: string,
    options?: {
        query?: Record<string, string | number>;
        responseType?: string;
    },
) => Promise<{ data: any }>;

const toPlain = <T,>(value: T): T => {
    const anyValue = value as any;
    if (anyValue && typeof anyValue.asMutable === "function") {
        return anyValue.asMutable({ deep: true });
    }
    return value;
};

const normalizeConfig = (input: any): AccessConfig => {
    const data = toPlain(input) || {};

    return {
        fullAccessGroups: Array.isArray(data.fullAccessGroups)
            ? data.fullAccessGroups.map((item: any) => String(item))
            : [],
        rules: Array.isArray(data.rules)
            ? data.rules.map((fieldItem: any) => ({
                id: String(fieldItem.id || ""),
                title: String(fieldItem.title || fieldItem.field || ""),
                field: String(fieldItem.field || ""),
                fieldType: fieldItem.fieldType,
                rules: Array.isArray(fieldItem.rules)
                    ? fieldItem.rules.map((rule: any) => ({
                        id: String(rule.id || ""),
                        operator: normalizeOperator(rule.operator),
                        isNot: rule.isNot === true,
                        value:
                            rule.value === undefined ? undefined : String(rule.value),
                        from: rule.from === undefined ? undefined : String(rule.from),
                        to: rule.to === undefined ? undefined : String(rule.to),
                        values: Array.isArray(rule.values)
                            ? rule.values.map((item: any) => String(item))
                            : [],
                        groups: Array.isArray(rule.groups)
                            ? rule.groups.map((item: any) => String(item))
                            : [],
                    }))
                    : [],
            }))
            : [],
    };
};

const normalizeOperator = (operator: any): RuleOperator => {
    if (operator === "range" || operator === "between") return "range";
    if (operator === "include" || operator === "in") return "include";
    if (operator === "like") return "like";
    if (operator === "before") return "before";
    if (operator === "after") return "after";
    return "equal";
};

const quoteValue = (value: string, fieldType?: AccessFieldType): string => {
    const trimmed = String(value ?? "").trim();

    if (fieldType === "number") return trimmed || "0";
    if (fieldType === "boolean") {
        if (["true", "1", "yes", "ha", "да"].includes(trimmed.toLowerCase()))
            return "1";
        return "0";
    }
    if (fieldType === "date") {
        // Для ArcGIS FeatureLayer чаще всего подходит timestamp/date literal.
        // Если в проекте другой формат даты, поменяй это место централизованно.
        return `DATE '${trimmed.replace(/'/g, "''")}'`;
    }

    if (!fieldType && /^-?\d+(\.\d+)?$/.test(trimmed)) return trimmed;

    return `'${trimmed.replace(/'/g, "''")}'`;
};

export const buildRuleWhere = (
    field: string,
    rule: AccessRule,
    fieldType?: AccessFieldType,
): string => {
    let where = "1=0";

    if (fieldType === "geometry") return "1=0";

    if (rule.operator === "equal") {
        where = `${field} = ${quoteValue(rule.value ?? "", fieldType)}`;
    }

    if (rule.operator === "range") {
        where = `${field} BETWEEN ${quoteValue(rule.from ?? "", fieldType)} AND ${quoteValue(rule.to ?? "", fieldType)}`;
    }

    if (rule.operator === "include") {
        const values = rule.values ?? [];
        where = `${field} IN (${values.map((value) => quoteValue(value, fieldType)).join(", ")})`;
    }

    if (rule.operator === "like") {
        where = `${field} LIKE ${quoteValue(rule.value ?? "", fieldType)}`;
    }

    if (rule.operator === "before") {
        where = `${field} < ${quoteValue(rule.value ?? "", fieldType)}`;
    }

    if (rule.operator === "after") {
        where = `${field} > ${quoteValue(rule.value ?? "", fieldType)}`;
    }

    return rule.isNot ? `NOT (${where})` : where;
};

export const buildWhereForGroup = (
    configInput: AccessConfig,
    groupId: string,
): string => {
    const config = normalizeConfig(configInput);
    const fieldParts: string[] = [];

    config.rules.forEach((fieldConfig) => {
        const ruleParts = fieldConfig.rules
            .filter((rule) => rule.groups.includes(groupId))
            .map((rule) =>
                buildRuleWhere(fieldConfig.field, rule, fieldConfig.fieldType),
            );

        if (ruleParts.length === 1) fieldParts.push(ruleParts[0]);
        if (ruleParts.length > 1) fieldParts.push(`(${ruleParts.join(" OR ")})`);
    });

    if (fieldParts.length === 0) return "1=0";
    return fieldParts.join(" AND ");
};

const getCurrentPortalUrl = (): string => {
    const state = getAppStore().getState() as any;
    return state?.portalUrl || state?.appContext?.portalUrl || "";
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
            .map((group: any) => ({
                id: String(group.id || group.groupId || ""),
                title: group.title ? String(group.title) : undefined,
            }))
            .filter((group: PortalUserGroup) => Boolean(group.id)),
    };
};

export const getCurrentPortalUserWithGroups = async (
    portalUrl?: string,
): Promise<PortalAccessUser | null> => {
    const storeUser = getUserFromStore();
    const resolvedPortalUrl = portalUrl || getCurrentPortalUrl();

    if (!storeUser?.username) return storeUser;

    if (!resolvedPortalUrl) return storeUser;

    try {
        const [esriRequest] = (await loadArcGISJSAPIModules(["esri/request"])) as [
            EsriRequestFunction,
        ];

        const userUrl = `${resolvedPortalUrl}/sharing/rest/community/users/${encodeURIComponent(storeUser.username)}`;
        const response = await esriRequest(userUrl, {
            query: { f: "json" },
            responseType: "json",
        });

        const data = response.data || {};
        const rawGroups = Array.isArray(data.groups)
            ? data.groups
            : storeUser.groups;

        return {
            username: String(data.username || storeUser.username),
            fullName: data.fullName || storeUser.fullName,
            groups: rawGroups
                .map((group: any) => ({
                    id: String(group.id || group.groupId || ""),
                    title: group.title ? String(group.title) : undefined,
                }))
                .filter((group: PortalUserGroup) => Boolean(group.id)),
        };
    } catch {
        return storeUser;
    }
};

const makeGroupWhere = (
    groupId: string,
    userGroupsById: Record<string, PortalUserGroup>,
    where: string,
): RuntimeGroupWhere => ({
    id: groupId,
    title: userGroupsById[groupId]?.title,
    where,
});

const createEmptyFieldInfo = (
    fieldConfig: AccessFieldRule,
): RuntimeAccessFieldInfo => ({
    field: fieldConfig.field,
    title: fieldConfig.title,
    fieldType: fieldConfig.fieldType,
    equal: [],
    include: [],
    range: [],
    like: [],
    before: [],
    after: [],
    notRules: [],
    whereParts: [],
});

const addRuleToAccessKeys = (
    accessKeys: Record<string, RuntimeAccessFieldInfo>,
    fieldConfig: AccessFieldRule,
    rule: AccessRule,
): void => {
    const key = fieldConfig.field;
    if (!accessKeys[key]) accessKeys[key] = createEmptyFieldInfo(fieldConfig);

    const info = accessKeys[key];
    const where = buildRuleWhere(fieldConfig.field, rule, fieldConfig.fieldType);
    info.whereParts.push(where);

    if (rule.isNot) info.notRules.push(where);

    if (rule.operator === "equal" && rule.value !== undefined)
        info.equal.push(rule.value);
    if (rule.operator === "include") info.include.push(...(rule.values ?? []));
    if (rule.operator === "range")
        info.range.push({ from: rule.from ?? "", to: rule.to ?? "" });
    if (rule.operator === "like" && rule.value !== undefined)
        info.like.push(rule.value);
    if (rule.operator === "before" && rule.value !== undefined)
        info.before.push(rule.value);
    if (rule.operator === "after" && rule.value !== undefined)
        info.after.push(rule.value);
};

const buildAccessKeys = (
    config: AccessConfig,
    matchedRuleGroupIds: Set<string>,
): Record<string, RuntimeAccessFieldInfo> => {
    const accessKeys: Record<string, RuntimeAccessFieldInfo> = {};

    config.rules.forEach((fieldConfig) => {
        fieldConfig.rules.forEach((rule) => {
            const isMatched = rule.groups.some((groupId) =>
                matchedRuleGroupIds.has(groupId),
            );
            if (isMatched) addRuleToAccessKeys(accessKeys, fieldConfig, rule);
        });
    });

    Object.values(accessKeys).forEach((info) => {
        info.equal = Array.from(new Set(info.equal));
        info.include = Array.from(new Set(info.include));
        info.like = Array.from(new Set(info.like));
        info.before = Array.from(new Set(info.before));
        info.after = Array.from(new Set(info.after));
        info.notRules = Array.from(new Set(info.notRules));
        info.whereParts = Array.from(new Set(info.whereParts));
    });

    return accessKeys;
};

const pushAccessValue = (
    target: Record<string, string[]>,
    field: string,
    value?: string,
): void => {
    const normalized = String(value ?? "").trim();
    if (!field || !normalized) return;

    if (!target[field]) target[field] = [];
    if (!target[field].includes(normalized)) target[field].push(normalized);
};

const buildAccessValues = (
    config: AccessConfig,
    matchedRuleGroupIds: Set<string>,
): Record<string, string | string[]> => {
    const groupedValues: Record<string, string[]> = {};

    config.rules.forEach((fieldConfig) => {
        fieldConfig.rules.forEach((rule) => {
            const isMatched = rule.groups.some((groupId) =>
                matchedRuleGroupIds.has(groupId),
            );
            if (!isMatched || rule.isNot) return;

            if (rule.operator === "equal") {
                pushAccessValue(groupedValues, fieldConfig.field, rule.value);
            }

            if (rule.operator === "include") {
                (rule.values ?? []).forEach((value) => {
                    pushAccessValue(groupedValues, fieldConfig.field, value);
                });
            }

            if (rule.operator === "range") {
                const from = String(rule.from ?? "").trim();
                const to = String(rule.to ?? "").trim();
                if (from || to)
                    pushAccessValue(groupedValues, fieldConfig.field, `${from}..${to}`);
            }

            if (
                rule.operator === "like" ||
                rule.operator === "before" ||
                rule.operator === "after"
            ) {
                pushAccessValue(groupedValues, fieldConfig.field, rule.value);
            }
        });
    });

    return Object.keys(groupedValues).reduce<Record<string, string | string[]>>(
        (acc, field) => {
            const values = groupedValues[field];
            acc[field] = values.length === 1 ? values[0] : values;
            return acc;
        },
        {},
    );
};

export const hasAnyAccessRule = (accessConfigInput: any): boolean => {
    const config = normalizeConfig(accessConfigInput);

    if (config.fullAccessGroups.length > 0) return true;

    return config.rules.some((fieldConfig) =>
        fieldConfig.rules.some(
            (rule) => Array.isArray(rule.groups) && rule.groups.length > 0,
        ),
    );
};

const getRuleAccessGroupIds = (config: AccessConfig): string[] => {
    return Array.from(
        new Set(
            config.rules.flatMap((field) =>
                field.rules.flatMap((rule) => rule.groups),
            ),
        ),
    ).sort();
};

const buildDebugText = (
    fullAccessGroups: RuntimeGroupWhere[],
    ruleAccessGroups: RuntimeGroupWhere[],
): string => {
    const label = (group: RuntimeGroupWhere): string => {
        const name = group.title ? `${group.title} (${group.id})` : group.id;
        return `  ${name}: ${group.where}`;
    };

    return [
        "FULL ACCESS:",
        ...(fullAccessGroups.length ? fullAccessGroups.map(label) : ["  —"]),
        "RULE ACCESS:",
        ...(ruleAccessGroups.length ? ruleAccessGroups.map(label) : ["  —"]),
    ].join("\n");
};

export const resolveWidgetAccess = async (
    accessConfigInput: any,
    options?: { portalUrl?: string },
): Promise<RuntimeAccessResult> => {
    try {
        const config = normalizeConfig(accessConfigInput);
        const hasRules = hasAnyAccessRule(config);
        const user = await getCurrentPortalUserWithGroups(options?.portalUrl);
        const userGroups = user?.groups ?? [];
        const userGroupsById = userGroups.reduce<Record<string, PortalUserGroup>>(
            (acc, group) => {
                acc[group.id] = group;
                return acc;
            },
            {},
        );

        const userGroupIds = userGroups.map((group) => group.id);
        const userGroupSet = new Set(userGroupIds);

        const fullAccessMatchedIds = config.fullAccessGroups.filter((groupId) =>
            userGroupSet.has(groupId),
        );

        const isFullAccess = fullAccessMatchedIds.length > 0;

        const ruleGroupIds = getRuleAccessGroupIds(config);
        const matchedRuleGroupIds = ruleGroupIds.filter((groupId) =>
            userGroupSet.has(groupId),
        );

        const fullAccessMatchedGroups = fullAccessMatchedIds.map((groupId) =>
            makeGroupWhere(groupId, userGroupsById, "1=1"),
        );

        const ruleAccessMatchedGroups = matchedRuleGroupIds.map((groupId) =>
            makeGroupWhere(
                groupId,
                userGroupsById,
                buildWhereForGroup(config, groupId),
            ),
        );

        const ruleWhereParts = ruleAccessMatchedGroups
            .map((item) => item.where)
            .filter((where) => where && where !== "1=0");

        const whereAccess = isFullAccess
            ? "1=1"
            : ruleWhereParts.length > 0
                ? ruleWhereParts.map((where) => `(${where})`).join(" OR ")
                : "1=0";

        const matchedRuleGroupSet = new Set(matchedRuleGroupIds);

        const hasUserMatchedAccess = isFullAccess || ruleWhereParts.length > 0;
        const accessValues = isFullAccess
            ? {}
            : buildAccessValues(config, matchedRuleGroupSet);
        const status: AccessStatus = !hasRules
            ? "no_rules"
            : !user
                ? "no_user"
                : isFullAccess
                    ? "full_access"
                    : ruleWhereParts.length > 0
                        ? "rule_access"
                        : "no_access";

        return {
            status,
            canAccess: status === "full_access" || status === "rule_access",
            user,
            hasAnyAccessRule: hasRules,
            hasUserMatchedAccess,
            userGroupIds,
            userGroups,
            isFullAccess,
            fullAccessMatchedGroups,
            ruleAccessMatchedGroups,
            whereAccess,
            defaultWhere: whereAccess,
            accessValues,
            accessKeys: isFullAccess
                ? {}
                : buildAccessKeys(config, matchedRuleGroupSet),
            debugWhereText: buildDebugText(
                fullAccessMatchedGroups,
                ruleAccessMatchedGroups,
            ),
        };
    } catch (error) {
        return {
            ...emptyResolvedAccess,
            status: "error",
            canAccess: false,
            hasAnyAccessRule: hasAnyAccessRule(accessConfigInput),
            errorMessage: error instanceof Error ? error.message : String(error),
        };
    }
};

export const combineWhereWithAccess = (
    accessWhere: string,
    userWhere?: string | null,
): string => {
    const base = accessWhere?.trim() || "1=0";
    const extra = userWhere?.trim();

    if (!extra || extra === "1=1") return base;
    if (base === "1=1") return extra;
    if (base === "1=0") return "1=0";

    return `(${base}) AND (${extra})`;
};

export const applyAccessWhereToLayer = (
    layer: __esri.FeatureLayer,
    accessWhere: string,
    userWhere?: string | null,
): void => {
    layer.definitionExpression = combineWhereWithAccess(accessWhere, userWhere);
};

/* -------------------------------------------------------------------------- */
/* React hook + context. Это можно держать в этом же файле Access.tsx.          */
/* -------------------------------------------------------------------------- */

export type UseAccessState = {
    loading: boolean;
    /**
     * Общий статус для UI. Пока loading=true, status тоже будет "loading".
     */
    status: AccessStatus;
    access: RuntimeAccessResult;
};

export const emptyResolvedAccess: RuntimeAccessResult = {
    status: "no_rules",
    canAccess: false,
    user: null,
    hasAnyAccessRule: false,
    hasUserMatchedAccess: false,
    userGroupIds: [],
    userGroups: [],
    isFullAccess: false,
    fullAccessMatchedGroups: [],
    ruleAccessMatchedGroups: [],
    whereAccess: "1=0",
    defaultWhere: "1=0",
    accessValues: {},
    accessKeys: {},
    debugWhereText: "FULL ACCESS:\n  —\nRULE ACCESS:\n  —",
};

export const useResolvedAccess = (
    accessConfig: any,
    options?: { portalUrl?: string },
): UseAccessState => {
    const [loading, setLoading] = React.useState(true);
    const [access, setAccess] =
        React.useState<RuntimeAccessResult>(emptyResolvedAccess);

    React.useEffect(() => {
        let cancelled = false;

        const run = async () => {
            setLoading(true);

            try {
                const result = await resolveWidgetAccess(accessConfig, options);
                if (!cancelled) setAccess(result);
            } finally {
                if (!cancelled) setLoading(false);
            }
        };

        void run();

        return () => {
            cancelled = true;
        };
    }, [accessConfig, options?.portalUrl]);

    return { loading, status: loading ? "loading" : access.status, access };
};

export type AccessContextValue = UseAccessState;

const AccessContext = React.createContext<AccessContextValue>({
    loading: true,
    status: "loading",
    access: emptyResolvedAccess,
});

export type AccessProviderProps = {
    accessConfig: any;
    portalUrl?: string;
    children: React.ReactNode;
};

export const AccessProvider = (props: AccessProviderProps) => {
    const value = useResolvedAccess(props.accessConfig, {
        portalUrl: props.portalUrl,
    });

    return (
        <AccessContext.Provider value={value}>
            {props.children}
        </AccessContext.Provider>
    );
};

export const useAccess = (): AccessContextValue => {
    return React.useContext(AccessContext);
};

export type AccessGateProps = {
    children: React.ReactNode;
    loadingText?: string;
    noRulesText?: string;
    noAccessText?: string;
};

const accessGateCenterStyle: React.CSSProperties = {
    width: "100%",
    minHeight: "220px",
    display: "flex",
    alignItems: "center",
    justifyContent: "center",
    textAlign: "center",
    padding: "20px",
};

export const AccessGate = (props: AccessGateProps) => {
    const { loading, access } = useAccess();

    if (loading) {
        return (
            <div style={accessGateCenterStyle}>
                {props.loadingText || "Проверка доступа..."}
            </div>
        );
    }

    if (access.status === "error") {
        return (
            <div style={accessGateCenterStyle}>
                {access.errorMessage || "Ошибка проверки доступа"}
            </div>
        );
    }

    if (access.status === "no_rules") {
        return (
            <div style={accessGateCenterStyle}>
                {props.noRulesText || "Не было установлено ни одного правила доступа"}
            </div>
        );
    }

    if (
        access.status === "no_user" ||
        access.status === "no_access" ||
        !access.canAccess ||
        access.whereAccess === "1=0"
    ) {
        return (
            <div style={accessGateCenterStyle}>
                {props.noAccessText || "Нет доступа"}
            </div>
        );
    }

    return <>{props.children}</>;
};
