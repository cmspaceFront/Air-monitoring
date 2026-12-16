import { React, getAppStore } from "jimu-core";
import { Button } from "jimu-ui";
import { loadArcGISJSAPIModules } from "jimu-arcgis";
import "./AccessSetting.css";

export type RuleOperator = "equal" | "range" | "include" | "like";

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
    rules: AccessRule[];
};

export type AccessFieldJoinOperator = "and" | "or";

export type AccessConfig = {
    fullAccessGroups: string[];
    rules: AccessFieldRule[];
    /**
     * Как объединять разные столбцы для одной группы.
     * Правила внутри одного столбца всегда объединяются через OR.
     */
    fieldJoinOperator?: AccessFieldJoinOperator;
};

type PortalGroupInfo = {
    id: string;
    title: string;
    usersCount: number | null;
    isUnavailable?: boolean;
};

type EsriRequestFunction = (
    url: string,
    options?: {
        query?: Record<string, string | number>;
        responseType?: string;
    },
) => Promise<{ data: any }>;

type DialogState = null | {
    type:
    | "addField"
    | "editField"
    | "deleteField"
    | "addRule"
    | "editRule"
    | "deleteRule"
    | "addGroup"
    | "editGroup"
    | "deleteGroup"
    | "addGlobalGroup"
    | "editGlobalGroup"
    | "deleteGlobalGroup";
    payload?: any;
};

const GLOBAL_ACCESS_ID = "__global_access__";

const EditIcon = () => (
    <svg className="buttonSvgIcon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M17.519531 0.078125 C17.234375 0.136719 16.917969 0.277344 16.691406 0.449219 C16.566406 0.539062 16.203125 0.882812 15.878906 1.207031 L15.292969 1.796875 L16.769531 3.269531 L18.242188 4.746094 L18.867188 4.121094 C19.214844 3.777344 19.558594 3.398438 19.640625 3.28125 C20.195312 2.445312 20.089844 1.371094 19.378906 0.660156 C18.882812 0.164062 18.1875 -0.0546875 17.519531 0.078125 Z" />
        <path d="M11.066406 6.023438 C8.390625 8.703125 7.734375 9.382812 7.703125 9.492188 C7.683594 9.566406 7.539062 10.277344 7.382812 11.074219 C7.191406 12.035156 7.105469 12.554688 7.121094 12.628906 C7.15625 12.765625 7.273438 12.882812 7.410156 12.917969 C7.558594 12.953125 10.539062 12.359375 10.691406 12.265625 C10.75 12.226562 12.277344 10.71875 14.082031 8.910156 L17.363281 5.625 L15.898438 4.160156 C15.09375 3.355469 14.425781 2.695312 14.414062 2.695312 C14.402344 2.695312 12.898438 4.195312 11.066406 6.023438 Z" />
        <path d="M2.042969 3.417969 C1.292969 3.554688 0.597656 4.085938 0.257812 4.785156 C-0.015625 5.347656 -0.00390625 4.953125 0.0078125 11.835938 L0.0195312 18.027344 L0.105469 18.28125 C0.234375 18.65625 0.457031 19.007812 0.742188 19.296875 C1.035156 19.589844 1.324219 19.769531 1.707031 19.902344 L1.972656 20 L14.644531 20 L14.949219 19.902344 C15.734375 19.65625 16.351562 19 16.589844 18.160156 C16.65625 17.925781 16.660156 17.671875 16.660156 14.273438 L16.660156 10.636719 L16.542969 10.449219 C16.371094 10.171875 16.082031 10.023438 15.769531 10.050781 C15.496094 10.074219 15.28125 10.203125 15.128906 10.4375 L15.019531 10.601562 L15 14.195312 C14.980469 17.484375 14.976562 17.804688 14.914062 17.914062 C14.820312 18.085938 14.597656 18.269531 14.425781 18.320312 C14.320312 18.351562 12.511719 18.359375 8.238281 18.351562 L2.199219 18.339844 L2.046875 18.234375 C1.964844 18.175781 1.851562 18.0625 1.796875 17.980469 L1.699219 17.835938 L1.6875 11.75 C1.679688 5.816406 1.679688 5.660156 1.753906 5.515625 C1.796875 5.4375 1.878906 5.324219 1.941406 5.265625 C2.1875 5.027344 2.015625 5.039062 5.804688 5.039062 C8.433594 5.039062 9.308594 5.027344 9.429688 4.992188 C9.652344 4.925781 9.894531 4.671875 9.957031 4.441406 C10.0625 4.070312 9.90625 3.679688 9.578125 3.488281 L9.394531 3.378906 L5.859375 3.371094 C3.078125 3.367188 2.265625 3.375 2.042969 3.417969 Z" />
    </svg>
);

const TrashIcon = () => (
    <svg className="buttonSvgIcon" viewBox="0 0 20 20" aria-hidden="true">
        <path d="M7.933594 1.9375 C7.609375 2.023438 7.289062 2.214844 7.058594 2.457031 C6.808594 2.714844 6.699219 2.925781 6.527344 3.445312 C6.386719 3.867188 6.203125 4.121094 5.921875 4.269531 C5.765625 4.351562 5.714844 4.355469 4.230469 4.375 C2.753906 4.394531 2.695312 4.398438 2.589844 4.476562 C2.207031 4.761719 2.207031 5.238281 2.589844 5.523438 L2.699219 5.605469 L17.300781 5.605469 L17.410156 5.523438 C17.792969 5.238281 17.792969 4.761719 17.410156 4.476562 C17.304688 4.398438 17.246094 4.394531 15.769531 4.375 C14.285156 4.355469 14.234375 4.351562 14.078125 4.269531 C13.796875 4.121094 13.613281 3.867188 13.472656 3.445312 C13.300781 2.925781 13.191406 2.714844 12.941406 2.457031 C12.703125 2.207031 12.390625 2.023438 12.050781 1.933594 C11.71875 1.847656 8.253906 1.851562 7.933594 1.9375 Z" />
        <path d="M4.121094 6.488281 C4.058594 6.503906 3.953125 6.566406 3.890625 6.625 C3.648438 6.851562 3.648438 6.640625 3.90625 10.496094 C4.179688 14.597656 4.210938 14.929688 4.351562 15.609375 C4.664062 17.097656 5.480469 17.824219 7.089844 18.050781 C7.546875 18.113281 11.496094 18.144531 12.324219 18.089844 C13.78125 17.992188 14.527344 17.6875 15.0625 16.976562 C15.398438 16.535156 15.570312 16.074219 15.699219 15.308594 C15.816406 14.613281 15.835938 14.371094 16.09375 10.5 C16.269531 7.871094 16.316406 6.96875 16.285156 6.886719 C16.222656 6.71875 16.015625 6.527344 15.851562 6.480469 C15.574219 6.40625 15.238281 6.566406 15.132812 6.820312 C15.09375 6.910156 15.003906 8.039062 14.84375 10.457031 C14.5625 14.679688 14.519531 15.113281 14.347656 15.644531 C14.1875 16.148438 13.894531 16.488281 13.492188 16.640625 C12.957031 16.839844 12.710938 16.855469 10 16.855469 C7.289062 16.855469 7.042969 16.839844 6.507812 16.640625 C6.105469 16.488281 5.8125 16.148438 5.652344 15.644531 C5.480469 15.113281 5.4375 14.679688 5.15625 10.457031 C4.996094 8.058594 4.90625 6.910156 4.867188 6.824219 C4.800781 6.664062 4.691406 6.570312 4.503906 6.5 C4.332031 6.441406 4.285156 6.4375 4.121094 6.488281 Z" />
    </svg>
);

const makeId = (): string => {
    return `${Date.now()}_${Math.random().toString(16).slice(2)}`;
};

export const defaultAccessConfig: AccessConfig = {
    fullAccessGroups: [],
    rules: [],
    fieldJoinOperator: "and",
};

const quoteValue = (value: string): string => {
    const trimmed = value.trim();

    if (/^-?\d+(\.\d+)?$/.test(trimmed)) {
        return trimmed;
    }

    return `'${trimmed.replace(/'/g, "''")}'`;
};

const normalizeOperator = (operator: any): RuleOperator => {
    if (operator === "equal") return "equal";
    if (operator === "range") return "range";
    if (operator === "include") return "include";
    if (operator === "like") return "like";

    if (operator === "eq") return "equal";
    if (operator === "between") return "range";
    if (operator === "in") return "include";

    return "equal";
};

const buildRuleWhere = (field: string, rule: AccessRule): string => {
    let where = "1=0";

    if (rule.operator === "equal") {
        where = `${field} = ${quoteValue(rule.value ?? "")}`;
    }

    if (rule.operator === "range") {
        where = `${field} BETWEEN ${quoteValue(rule.from ?? "")} AND ${quoteValue(rule.to ?? "")}`;
    }

    if (rule.operator === "include") {
        const values = rule.values ?? [];
        where = `${field} IN (${values.map(quoteValue).join(", ")})`;
    }

    if (rule.operator === "like") {
        where = `${field} LIKE ${quoteValue(rule.value ?? "")}`;
    }

    return rule.isNot ? `NOT (${where})` : where;
};

const wrapWherePart = (value: string, shouldWrap: boolean): string => {
    return shouldWrap ? `(${value})` : value;
};

const buildWhereForGroup = (config: AccessConfig, groupId: string): string => {
    const joinWord = "AND";
    const fieldParts: string[] = [];

    config.rules.forEach((field) => {
        const ruleParts = field.rules
            .filter((rule) => rule.groups.includes(groupId))
            .map((rule) => buildRuleWhere(field.field, rule));

        if (ruleParts.length === 1) {
            fieldParts.push(ruleParts[0]);
        }

        if (ruleParts.length > 1) {
            fieldParts.push(`(${ruleParts.join(" OR ")})`);
        }
    });

    if (fieldParts.length === 0) return "1=0";

    return fieldParts
        .map((part) => wrapWherePart(part, fieldParts.length > 1 && /\sOR\s/.test(part)))
        .join(` ${joinWord} `);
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


const normalizeLoadedConfig = (data: any): AccessConfig => {
    const fieldJoinOperator: AccessFieldJoinOperator =
        data?.fieldJoinOperator === "or" ? "or" : "and";

    return {
        fullAccessGroups: Array.isArray(data?.fullAccessGroups)
            ? data.fullAccessGroups.map((item: any) => String(item))
            : [],
        rules: Array.isArray(data?.rules)
            ? data.rules.map((fieldItem: any) => ({
                id: fieldItem.id || makeId(),
                title: fieldItem.title || "",
                field: fieldItem.field || "",
                rules: Array.isArray(fieldItem.rules)
                    ? fieldItem.rules.map((rule: any) => ({
                        id: rule.id || makeId(),
                        operator: normalizeOperator(rule.operator),
                        isNot: rule.isNot === true,
                        value: rule.value,
                        from: rule.from,
                        to: rule.to,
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
        fieldJoinOperator,
    };
};

const cloneAccessConfig = (data: AccessConfig): AccessConfig => {
    return normalizeLoadedConfig(JSON.parse(JSON.stringify(data)));
};

const getInitialAccessConfig = (widgetConfig: any): AccessConfig => {
    const storedConfig = widgetConfig?.accessConfig;

    if (!storedConfig) {
        return cloneAccessConfig(defaultAccessConfig);
    }

    const plainConfig =
        typeof storedConfig.asMutable === "function"
            ? storedConfig.asMutable({ deep: true })
            : storedConfig;

    return normalizeLoadedConfig(plainConfig);
};

const getConfigGroupIds = (config: AccessConfig): string[] => {
    const groupIds = [
        ...config.fullAccessGroups,
        ...config.rules.flatMap((field) =>
            field.rules.flatMap((rule) => rule.groups),
        ),
    ];

    return Array.from(new Set(groupIds)).sort();
};

const getPortalGroupInfo = async (
    esriRequest: EsriRequestFunction,
    portalUrl: string,
    groupId: string,
): Promise<PortalGroupInfo> => {
    const encodedGroupId = encodeURIComponent(groupId);
    const groupUrl = `${portalUrl}/sharing/rest/community/groups/${encodedGroupId}`;

    try {
        const groupResponse = await esriRequest(groupUrl, {
            query: { f: "json" },
            responseType: "json",
        });

        if (groupResponse.data?.error) {
            throw new Error(groupResponse.data.error.message || "Группа недоступна");
        }

        let usersCount: number | null = null;

        try {
            const usersResponse = await esriRequest(`${groupUrl}/userList`, {
                query: {
                    f: "json",
                    start: 1,
                    num: 1,
                },
                responseType: "json",
            });

            if (
                !usersResponse.data?.error &&
                typeof usersResponse.data?.total === "number"
            ) {
                /*
                 * userList возвращает owner отдельно от массива users.
                 * Поэтому добавляем владельца к количеству остальных пользователей.
                 */
                usersCount = usersResponse.data.total;
                // + (usersResponse.data.owner?.username ? 1 : 0);
            }
        } catch {
            usersCount = null;
        }

        return {
            id: groupId,
            title: groupResponse.data?.title || "Без названия",
            usersCount,
        };
    } catch {
        return {
            id: groupId,
            title: "Название недоступно",
            usersCount: null,
            isUnavailable: true,
        };
    }
};

export type AccessSettingProps = {
    value?: AccessConfig;
    onChange: (config: AccessConfig) => void;
    buttonLabel?: string;
    title?: string;
    description?: string;
};

export default function AccessSetting(props: AccessSettingProps) {
    const [showModal, setShowModal] = React.useState<boolean>(false);
    const [config, setConfig] = React.useState<AccessConfig>(() =>
        normalizeLoadedConfig(props.value ?? defaultAccessConfig),
    );
    const [savedConfig, setSavedConfig] = React.useState<AccessConfig>(() =>
        normalizeLoadedConfig(props.value ?? defaultAccessConfig),
    );
    const [hasUnsavedChanges, setHasUnsavedChanges] =
        React.useState<boolean>(false);
    const [notice, setNotice] = React.useState<string | null>(null);
    const noticeTimer = React.useRef<number | null>(null);

    const showNotice = (message: string): void => {
        if (noticeTimer.current !== null) {
            window.clearTimeout(noticeTimer.current);
        }

        setNotice(message);
        noticeTimer.current = window.setTimeout(() => {
            setNotice(null);
            noticeTimer.current = null;
        }, 1800);
    };

    React.useEffect(() => {
        return () => {
            if (noticeTimer.current !== null) {
                window.clearTimeout(noticeTimer.current);
            }
        };
    }, []);

    const setDraftConfig = (
        update: (previous: AccessConfig) => AccessConfig,
    ): void => {
        setConfig((previous) => update(previous));
        setHasUnsavedChanges(true);
    };
    const [groupsInfo, setGroupsInfo] = React.useState<
        Record<string, PortalGroupInfo>
    >({});
    const [groupsLoading, setGroupsLoading] = React.useState<boolean>(false);

    const groupIdsSignature = getConfigGroupIds(config).join("|");

    React.useEffect(() => {
        let isCancelled = false;

        const loadGroupsInfo = async (): Promise<void> => {
            const groupIds = getConfigGroupIds(config);

            if (groupIds.length === 0) {
                setGroupsInfo({});
                return;
            }

            const portalUrl = getAppStore().getState()?.portalUrl;

            if (!portalUrl) {
                return;
            }

            setGroupsLoading(true);

            try {
                const [esriRequest] = (await loadArcGISJSAPIModules([
                    "esri/request",
                ])) as [EsriRequestFunction];

                const result = await Promise.all(
                    groupIds.map((groupId) =>
                        getPortalGroupInfo(esriRequest, portalUrl, groupId),
                    ),
                );

                if (!isCancelled) {
                    const mapped = result.reduce<Record<string, PortalGroupInfo>>(
                        (value, item) => {
                            value[item.id] = item;
                            return value;
                        },
                        {},
                    );

                    setGroupsInfo(mapped);
                }
            } finally {
                if (!isCancelled) {
                    setGroupsLoading(false);
                }
            }
        };

        void loadGroupsInfo();

        return () => {
            isCancelled = true;
        };
    }, [groupIdsSignature]);

    const [selectedId, setSelectedId] = React.useState<string>(GLOBAL_ACCESS_ID);
    const [dialog, setDialog] = React.useState<DialogState>(null);

    const [selectedRuleIds, setSelectedRuleIds] = React.useState<string[]>([]);
    const [selectedGroupKeys, setSelectedGroupKeys] = React.useState<string[]>(
        [],
    );

    const [formTitle, setFormTitle] = React.useState<string>("");
    const [formField, setFormField] = React.useState<string>("");
    const [formGroup, setFormGroup] = React.useState<string>("");

    const [ruleOperator, setRuleOperator] = React.useState<RuleOperator>("equal");
    const [ruleIsNot, setRuleIsNot] = React.useState<boolean>(false);
    const [ruleValue, setRuleValue] = React.useState<string>("");
    const [ruleFrom, setRuleFrom] = React.useState<string>("");
    const [ruleTo, setRuleTo] = React.useState<string>("");
    const [ruleValues, setRuleValues] = React.useState<string[]>([]);
    const [newListValue, setNewListValue] = React.useState<string>("");
    const [fieldSearch, setFieldSearch] = React.useState<string>("");
    const [groupSearch, setGroupSearch] = React.useState<string>("");
    const [showWherePreview, setShowWherePreview] = React.useState<boolean>(false);

    const selectedField =
        selectedId === GLOBAL_ACCESS_ID
            ? null
            : (config.rules.find((item) => item.id === selectedId) ?? null);

    const renderGroupIdentity = (groupId: string) => {
        const groupInfo = groupsInfo[groupId];
        const groupTitle = groupInfo?.title ??
            (groupsLoading ? "Загрузка..." : "Название недоступно");

        return (
            <div className="groupIdentity">
                <div className="groupIdTitleLine">
                    <span className="groupTitleAfterId">{groupTitle} —</span>
                    <button
                        type="button"
                        className="groupIdCopyButton"
                        title="Скопировать ID"
                        onClick={(event) => {
                            event.stopPropagation();
                            void copyGroupId(groupId);
                        }}
                    >
                        {groupId}
                    </button>
                </div>

                {groupInfo?.usersCount !== null &&
                    groupInfo?.usersCount !== undefined && (
                        <div className="groupMembers">
                            Пользователей: {groupInfo.usersCount}
                        </div>
                    )}
            </div>
        );
    };

    const resetSelection = () => {
        setSelectedRuleIds([]);
        setSelectedGroupKeys([]);
    };

    const selectLeftItem = (id: string) => {
        setSelectedId(id);
        resetSelection();
    };

    const resetRuleForm = () => {
        setRuleOperator("equal");
        setRuleIsNot(false);
        setRuleValue("");
        setRuleFrom("");
        setRuleTo("");
        setRuleValues([]);
        setNewListValue("");
    };

    const getRuleFromForm = (): AccessRule | null => {
        if (ruleOperator === "equal") {
            if (!ruleValue.trim()) return null;

            return {
                id: makeId(),
                operator: "equal",
                isNot: ruleIsNot,
                value: ruleValue.trim(),
                groups: [],
            };
        }

        if (ruleOperator === "range") {
            if (!ruleFrom.trim() || !ruleTo.trim()) return null;

            return {
                id: makeId(),
                operator: "range",
                isNot: ruleIsNot,
                from: ruleFrom.trim(),
                to: ruleTo.trim(),
                groups: [],
            };
        }

        if (ruleOperator === "include") {
            const cleanValues = ruleValues.reduce<string[]>((result, item) => {
                const value = item.trim();

                if (value && !result.includes(value)) {
                    result.push(value);
                }

                return result;
            }, []);

            if (cleanValues.length === 0) return null;

            return {
                id: makeId(),
                operator: "include",
                isNot: ruleIsNot,
                values: cleanValues,
                groups: [],
            };
        }

        if (ruleOperator === "like") {
            if (!ruleValue.trim()) return null;

            return {
                id: makeId(),
                operator: "like",
                isNot: ruleIsNot,
                value: ruleValue.trim(),
                groups: [],
            };
        }

        return null;
    };

    const fillRuleForm = (rule: AccessRule) => {
        setRuleOperator(rule.operator);
        setRuleIsNot(rule.isNot === true);
        setRuleValue(rule.value ?? "");
        setRuleFrom(rule.from ?? "");
        setRuleTo(rule.to ?? "");
        setRuleValues(rule.values ?? []);
        setNewListValue("");
    };

    const openAddField = () => {
        setFormTitle("");
        setFormField("");
        resetRuleForm();
        setDialog({ type: "addField" });
    };

    const openEditField = () => {
        if (!selectedField) return;

        setFormTitle(selectedField.title);
        setFormField(selectedField.field);

        setDialog({
            type: "editField",
            payload: {
                fieldId: selectedField.id,
            },
        });
    };

    const saveField = () => {
        if (!formTitle.trim() || !formField.trim()) return;

        if (dialog?.type === "addField") {
            const firstRule = getRuleFromForm();

            const newField: AccessFieldRule = {
                id: makeId(),
                title: formTitle.trim(),
                field: formField.trim(),
                rules: firstRule ? [firstRule] : [],
            };

            setDraftConfig((prev) => ({
                ...prev,
                rules: [...prev.rules, newField],
            }));

            setSelectedId(newField.id);
            resetSelection();
        }

        if (dialog?.type === "editField") {
            setDraftConfig((prev) => ({
                ...prev,
                rules: prev.rules.map((item) =>
                    item.id === dialog.payload.fieldId
                        ? {
                            ...item,
                            title: formTitle.trim(),
                            field: formField.trim(),
                        }
                        : item,
                ),
            }));
        }

        setDialog(null);
    };

    const deleteField = () => {
        if (!selectedField) return;

        setDraftConfig((prev) => {
            const nextRules = prev.rules.filter(
                (item) => item.id !== selectedField.id,
            );

            setSelectedId(nextRules[0]?.id ?? GLOBAL_ACCESS_ID);
            resetSelection();

            return {
                ...prev,
                rules: nextRules,
            };
        });

        setDialog(null);
    };

    const openAddRule = () => {
        resetRuleForm();
        setDialog({ type: "addRule" });
    };

    const openEditRule = (rule: AccessRule) => {
        fillRuleForm(rule);

        setDialog({
            type: "editRule",
            payload: {
                ruleId: rule.id,
            },
        });
    };

    const saveRule = () => {
        if (!selectedField) return;

        const formRule = getRuleFromForm();

        if (!formRule) {
            alert("Заполни значение правила");
            return;
        }

        if (dialog?.type === "addRule") {
            setDraftConfig((prev) => ({
                ...prev,
                rules: prev.rules.map((field) =>
                    field.id === selectedField.id
                        ? {
                            ...field,
                            rules: [...field.rules, formRule],
                        }
                        : field,
                ),
            }));
        }

        if (dialog?.type === "editRule") {
            setDraftConfig((prev) => ({
                ...prev,
                rules: prev.rules.map((field) =>
                    field.id === selectedField.id
                        ? {
                            ...field,
                            rules: field.rules.map((rule) =>
                                rule.id === dialog.payload.ruleId
                                    ? {
                                        ...formRule,
                                        id: rule.id,
                                        groups: rule.groups,
                                    }
                                    : rule,
                            ),
                        }
                        : field,
                ),
            }));
        }

        setDialog(null);
    };

    const deleteRule = () => {
        if (!selectedField || !dialog?.payload?.ruleId) return;

        setDraftConfig((prev) => ({
            ...prev,
            rules: prev.rules.map((field) =>
                field.id === selectedField.id
                    ? {
                        ...field,
                        rules: field.rules.filter(
                            (rule) => rule.id !== dialog.payload.ruleId,
                        ),
                    }
                    : field,
            ),
        }));

        setSelectedRuleIds((prev) =>
            prev.filter((id) => id !== dialog.payload.ruleId),
        );
        setSelectedGroupKeys([]);

        setDialog(null);
    };

    const toggleRuleSelect = (ruleId: string) => {
        setSelectedRuleIds((prev) =>
            prev.includes(ruleId)
                ? prev.filter((id) => id !== ruleId)
                : [...prev, ruleId],
        );
    };

    const deleteSelectedRules = () => {
        if (!selectedField || selectedRuleIds.length === 0) return;

        setDraftConfig((prev) => ({
            ...prev,
            rules: prev.rules.map((field) =>
                field.id === selectedField.id
                    ? {
                        ...field,
                        rules: field.rules.filter(
                            (rule) => !selectedRuleIds.includes(rule.id),
                        ),
                    }
                    : field,
            ),
        }));

        setSelectedRuleIds([]);
        setSelectedGroupKeys([]);
    };

    const makeGroupKey = (ruleId: string, index: number): string => {
        return `${ruleId}_${index}`;
    };

    const makeGlobalGroupKey = (index: number): string => {
        return `global_${index}`;
    };

    const autoSelectedGroupKeys = selectedField
        ? selectedField.rules.reduce<string[]>((result, rule) => {
            if (!selectedRuleIds.includes(rule.id)) return result;

            rule.groups.forEach((_, index) => {
                result.push(makeGroupKey(rule.id, index));
            });

            return result;
        }, [])
        : [];

    const effectiveSelectedGroupKeys = Array.from(
        new Set([...selectedGroupKeys, ...autoSelectedGroupKeys]),
    );

    const selectedGroupsCount =
        selectedId === GLOBAL_ACCESS_ID
            ? selectedGroupKeys.length
            : effectiveSelectedGroupKeys.length;

    const filteredFields = config.rules.filter((item) => {
        const search = fieldSearch.trim().toLowerCase();

        if (!search) return true;

        return (
            item.title.toLowerCase().includes(search) ||
            item.field.toLowerCase().includes(search)
        );
    });

    const groupMatchesSearch = (groupId: string): boolean => {
        const search = groupSearch.trim().toLowerCase();

        if (!search) return true;

        const groupInfo = groupsInfo[groupId];

        return (
            groupId.toLowerCase().includes(search) ||
            (groupInfo?.title ?? "").toLowerCase().includes(search)
        );
    };

    const getPreviewGroupLabel = (groupId: string): string => {
        const groupInfo = groupsInfo[groupId];
        const groupTitle = groupInfo?.title?.trim();

        if (!groupTitle) return groupId;

        return `${groupTitle} (${groupId})`;
    };

    const buildConfigWherePreview = (): string => {
        const fullAccessLines = config.fullAccessGroups.length > 0
            ? config.fullAccessGroups.map((groupId) => `  ${getPreviewGroupLabel(groupId)}: 1=1`)
            : ["  —"];

        const ruleGroupIds = getRuleAccessGroupIds(config);
        const ruleAccessLines = ruleGroupIds.length > 0
            ? ruleGroupIds.map((groupId) => `  ${getPreviewGroupLabel(groupId)}: ${buildWhereForGroup(config, groupId)}`)
            : ["  —"];

        return [
            "FULL ACCESS:",
            ...fullAccessLines,
            "RULE ACCESS:",
            ...ruleAccessLines,
        ].join("\n");
    };

    const copyConfigWherePreview = async (): Promise<void> => {
        try {
            await navigator.clipboard.writeText(buildConfigWherePreview());
            showNotice("WHERE скопирован");
        } catch {
            showNotice("Не удалось скопировать WHERE");
        }
    };

    const setFieldJoinOperator = (operator: AccessFieldJoinOperator): void => {
        setDraftConfig((prev) => ({
            ...prev,
            fieldJoinOperator: operator,
        }));
    };

    const getRuleWarnings = (field: AccessFieldRule, rule: AccessRule): string[] => {
        const warnings: string[] = [];
        const currentWhere = buildRuleWhere(field.field, rule);
        const duplicates = field.rules.filter(
            (item) => item.id !== rule.id && buildRuleWhere(field.field, item) === currentWhere,
        );

        if (duplicates.length > 0) warnings.push("Дублирует другое правило");
        if (rule.groups.length === 0) warnings.push("Нет групп доступа");

        if (rule.operator === "equal" && !(rule.value ?? "").trim()) {
            warnings.push("Пустое значение");
        }

        if (rule.operator === "like" && !(rule.value ?? "").trim()) {
            warnings.push("Пустое LIKE значение");
        }

        if (rule.operator === "include" && (rule.values ?? []).length === 0) {
            warnings.push("IN без значений");
        }

        if (rule.operator === "range") {
            const from = Number(rule.from);
            const to = Number(rule.to);

            if (!(rule.from ?? "").trim() || !(rule.to ?? "").trim()) {
                warnings.push("Range заполнен не полностью");
            } else if (!Number.isNaN(from) && !Number.isNaN(to) && from > to) {
                warnings.push("Range не выполнится: от больше чем до");
            }
        }

        return warnings;
    };

    const getFieldWarningsCount = (field: AccessFieldRule): number => {
        return field.rules.reduce(
            (total, rule) => total + getRuleWarnings(field, rule).length,
            0,
        );
    };

    const toggleGroupSelect = (key: string, isLocked = false) => {
        if (isLocked) return;

        setSelectedGroupKeys((prev) =>
            prev.includes(key) ? prev.filter((item) => item !== key) : [...prev, key],
        );
    };

    const deleteSelectedGroups = () => {
        const groupKeysForDelete =
            selectedId === GLOBAL_ACCESS_ID
                ? selectedGroupKeys
                : effectiveSelectedGroupKeys;

        if (groupKeysForDelete.length === 0) return;

        if (selectedId === GLOBAL_ACCESS_ID) {
            setDraftConfig((prev) => ({
                ...prev,
                fullAccessGroups: prev.fullAccessGroups.filter(
                    (_, index) => !groupKeysForDelete.includes(makeGlobalGroupKey(index)),
                ),
            }));
        }

        if (selectedField) {
            setDraftConfig((prev) => ({
                ...prev,
                rules: prev.rules.map((field) =>
                    field.id === selectedField.id
                        ? {
                            ...field,
                            rules: field.rules.map((rule) => ({
                                ...rule,
                                groups: rule.groups.filter(
                                    (_, index) =>
                                        !groupKeysForDelete.includes(makeGroupKey(rule.id, index)),
                                ),
                            })),
                        }
                        : field,
                ),
            }));
        }

        setSelectedGroupKeys([]);
    };

    const openAddGroup = (ruleId: string) => {
        setFormGroup("");

        setDialog({
            type: "addGroup",
            payload: {
                ruleId,
            },
        });
    };

    const openEditGroup = (
        ruleId: string,
        groupIndex: number,
        groupValue: string,
    ) => {
        setFormGroup(groupValue);

        setDialog({
            type: "editGroup",
            payload: {
                ruleId,
                groupIndex,
            },
        });
    };

    const saveGroup = () => {
        if (!selectedField || !formGroup.trim()) return;

        if (dialog?.type === "addGroup") {
            const targetRule = selectedField.rules.find(
                (rule) => rule.id === dialog.payload.ruleId,
            );

            if (targetRule?.groups.some((group) => group.trim() === formGroup.trim())) {
                showNotice("Такая группа уже добавлена");
                return;
            }

            setDraftConfig((prev) => ({
                ...prev,
                rules: prev.rules.map((field) =>
                    field.id === selectedField.id
                        ? {
                            ...field,
                            rules: field.rules.map((rule) =>
                                rule.id === dialog.payload.ruleId
                                    ? {
                                        ...rule,
                                        groups: [...rule.groups, formGroup.trim()],
                                    }
                                    : rule,
                            ),
                        }
                        : field,
                ),
            }));
        }

        if (dialog?.type === "editGroup") {
            setDraftConfig((prev) => ({
                ...prev,
                rules: prev.rules.map((field) =>
                    field.id === selectedField.id
                        ? {
                            ...field,
                            rules: field.rules.map((rule) =>
                                rule.id === dialog.payload.ruleId
                                    ? {
                                        ...rule,
                                        groups: rule.groups.map((group, index) =>
                                            index === dialog.payload.groupIndex
                                                ? formGroup.trim()
                                                : group,
                                        ),
                                    }
                                    : rule,
                            ),
                        }
                        : field,
                ),
            }));
        }

        setDialog(null);
    };

    const deleteGroup = () => {
        if (!selectedField || !dialog?.payload) return;

        setDraftConfig((prev) => ({
            ...prev,
            rules: prev.rules.map((field) =>
                field.id === selectedField.id
                    ? {
                        ...field,
                        rules: field.rules.map((rule) =>
                            rule.id === dialog.payload.ruleId
                                ? {
                                    ...rule,
                                    groups: rule.groups.filter(
                                        (_, index) => index !== dialog.payload.groupIndex,
                                    ),
                                }
                                : rule,
                        ),
                    }
                    : field,
            ),
        }));

        setSelectedGroupKeys((prev) =>
            prev.filter(
                (key) =>
                    key !==
                    makeGroupKey(dialog.payload.ruleId, dialog.payload.groupIndex),
            ),
        );

        setDialog(null);
    };

    const openAddGlobalGroup = () => {
        setFormGroup("");
        setDialog({ type: "addGlobalGroup" });
    };

    const openEditGlobalGroup = (groupIndex: number, groupValue: string) => {
        setFormGroup(groupValue);

        setDialog({
            type: "editGlobalGroup",
            payload: {
                groupIndex,
            },
        });
    };

    const saveGlobalGroup = () => {
        if (!formGroup.trim()) return;

        if (dialog?.type === "addGlobalGroup") {
            if (config.fullAccessGroups.some((group) => group.trim() === formGroup.trim())) {
                showNotice("Такая группа уже добавлена");
                return;
            }

            setDraftConfig((prev) => ({
                ...prev,
                fullAccessGroups: [...prev.fullAccessGroups, formGroup.trim()],
            }));
        }

        if (dialog?.type === "editGlobalGroup") {
            setDraftConfig((prev) => ({
                ...prev,
                fullAccessGroups: prev.fullAccessGroups.map((group, index) =>
                    index === dialog.payload.groupIndex ? formGroup.trim() : group,
                ),
            }));
        }

        setDialog(null);
    };

    const deleteGlobalGroup = () => {
        if (!dialog?.payload) return;

        setDraftConfig((prev) => ({
            ...prev,
            fullAccessGroups: prev.fullAccessGroups.filter(
                (_, index) => index !== dialog.payload.groupIndex,
            ),
        }));

        setSelectedGroupKeys((prev) =>
            prev.filter(
                (key) => key !== makeGlobalGroupKey(dialog.payload.groupIndex),
            ),
        );

        setDialog(null);
    };

    const hasSameInValue = (values: string[], value: string, ignoreIndex?: number): boolean => {
        const normalizedValue = value.trim();

        if (!normalizedValue) return false;

        return values.some((item, index) => {
            if (ignoreIndex !== undefined && index === ignoreIndex) return false;

            return item.trim() === normalizedValue;
        });
    };

    const addValueToInList = () => {
        const value = newListValue.trim();

        if (!value) return;

        if (hasSameInValue(ruleValues, value)) {
            showNotice("Такое значение уже добавлено");
            return;
        }

        setRuleValues((prev) => [...prev, value]);
        setNewListValue("");
    };

    const removeValueFromInList = (indexForRemove: number) => {
        setRuleValues((prev) =>
            prev.filter((_, index) => index !== indexForRemove),
        );
    };

    const updateValueInList = (indexForUpdate: number, value: string) => {
        const nextValue = value.trim();

        if (nextValue && hasSameInValue(ruleValues, nextValue, indexForUpdate)) {
            showNotice("Такое значение уже добавлено");
            return;
        }

        setRuleValues((prev) =>
            prev.map((item, index) => (index === indexForUpdate ? value : item)),
        );
    };

    const downloadJson = () => {
        const blob = new Blob([JSON.stringify(config, null, 4)], {
            type: "application/json",
        });

        const url = URL.createObjectURL(blob);
        const link = document.createElement("a");

        link.href = url;
        link.download = "access-config.json";
        link.click();

        URL.revokeObjectURL(url);
    };

    const uploadJson = (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];

        if (!file) return;

        const reader = new FileReader();

        reader.onload = () => {
            try {
                const parsed = JSON.parse(String(reader.result));
                const normalized = normalizeLoadedConfig(parsed);

                setDraftConfig(() => normalized);
                setSelectedId(GLOBAL_ACCESS_ID);
                resetSelection();
            } catch {
                alert("Неверная структура JSON");
            }
        };

        reader.readAsText(file);
        event.target.value = "";
    };

    const copyGroupId = async (groupId: string): Promise<void> => {
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(groupId);
            } else {
                const temporaryInput = document.createElement("textarea");
                temporaryInput.value = groupId;
                temporaryInput.style.position = "fixed";
                temporaryInput.style.opacity = "0";
                document.body.appendChild(temporaryInput);
                temporaryInput.focus();
                temporaryInput.select();
                document.execCommand("copy");
                document.body.removeChild(temporaryInput);
            }

            showNotice("ID скопирован");
        } catch {
            showNotice("Не удалось скопировать ID");
        }
    };

    const applyConfig = (): void => {
        const nextConfig = cloneAccessConfig(config);

        props.onChange(nextConfig);
        setSavedConfig(nextConfig);
        setHasUnsavedChanges(false);
        showNotice("Настройки применены");
    };

    const cancelConfigChanges = (): void => {
        setConfig(cloneAccessConfig(savedConfig));
        setSelectedId(GLOBAL_ACCESS_ID);
        setDialog(null);
        resetSelection();
        setHasUnsavedChanges(false);
        showNotice("Изменения отменены");
    };

    const buildWhereForCurrentUser = (userGroups: string[]): string => {
        const hasFullAccess = config.fullAccessGroups.some((group) =>
            userGroups.includes(group),
        );

        if (hasFullAccess) return "1=1";

        const allowedRules: string[] = [];

        config.rules.forEach((field) => {
            field.rules.forEach((rule) => {
                const hasRuleAccess = rule.groups.some((group) =>
                    userGroups.includes(group),
                );

                if (hasRuleAccess) {
                    allowedRules.push(`(${buildRuleWhere(field.field, rule)})`);
                }
            });
        });

        return allowedRules.length > 0 ? allowedRules.join(" OR ") : "1=0";
    };

    const getPreviewFieldName = (): string => {
        if (dialog?.type === "addField") {
            return formField.trim();
        }

        return selectedField?.field ?? "";
    };

    const renderRuleForm = () => {
        const previewFieldName = getPreviewFieldName();

        return (
            <>
                <div className="ruleModeRow">
                    <div className="operatorTabs fourTabs">
                        <button
                            className={ruleOperator === "equal" ? "active" : ""}
                            onClick={() => setRuleOperator("equal")}
                        >
                            Equal
                        </button>

                        <button
                            className={ruleOperator === "range" ? "active" : ""}
                            onClick={() => setRuleOperator("range")}
                        >
                            Range
                        </button>

                        <button
                            className={ruleOperator === "include" ? "active" : ""}
                            onClick={() => setRuleOperator("include")}
                        >
                            Include
                        </button>

                        <button
                            className={ruleOperator === "like" ? "active" : ""}
                            onClick={() => setRuleOperator("like")}
                        >
                            Like
                        </button>
                    </div>

                    <button
                        className={`notToggleButton ${ruleIsNot ? "active" : ""}`}
                        onClick={() => setRuleIsNot((value) => !value)}
                        title="Инвертировать условие"
                    >
                        NOT
                    </button>
                </div>

                {(ruleOperator === "equal" || ruleOperator === "like") && (
                    <input
                        className="dialogInput"
                        placeholder="Значение"
                        value={ruleValue}
                        onChange={(e) => setRuleValue(e.target.value)}
                    />
                )}

                {ruleOperator === "range" && (
                    <div className="twoInputGrid">
                        <input
                            className="dialogInput"
                            placeholder="От"
                            value={ruleFrom}
                            onChange={(e) => setRuleFrom(e.target.value)}
                        />

                        <input
                            className="dialogInput"
                            placeholder="До"
                            value={ruleTo}
                            onChange={(e) => setRuleTo(e.target.value)}
                        />
                    </div>
                )}

                {ruleOperator === "include" && (
                    <div className="inListArea">
                        <div className="inAddRow">
                            <input
                                className="dialogInput"
                                placeholder="Значение"
                                value={newListValue}
                                onChange={(e) => setNewListValue(e.target.value)}
                            />

                            <button className="smallButton" onClick={addValueToInList}>
                                Добавить
                            </button>
                        </div>

                        {ruleValues.length === 0 ? (
                            <div className="emptyMini">Список пуст</div>
                        ) : (
                            ruleValues.map((value, index) => (
                                <div className="inValueRow" key={`${value}_${index}`}>
                                    <input
                                        className="dialogInput"
                                        placeholder="Значение"
                                        value={value}
                                        onChange={(e) => updateValueInList(index, e.target.value)}
                                    />

                                    <button
                                        className="miniIconButton danger"
                                        onClick={() => removeValueFromInList(index)}
                                    >
                                        <TrashIcon />
                                    </button>
                                </div>
                            ))
                        )}
                    </div>
                )}

                {previewFieldName && (
                    <div className="previewWhere">
                        <div>Итоговое условие:</div>
                        <span>
                            {(() => {
                                const tempRule = getRuleFromForm();

                                return tempRule
                                    ? buildRuleWhere(previewFieldName, tempRule)
                                    : `${previewFieldName} ...`;
                            })()}
                        </span>
                    </div>
                )}
            </>
        );
    };

    return (
        <div className="settingArea">
            {notice && <div className="settingNotice">{notice}</div>}

            <div className="settingsContent">
                <div className="accessControlCard">
                    <div className="accessControlHeader">
                        <div className="accessControlTitle">
                            {props.title ?? "Доступ к данным"}
                        </div>
                        <div className="accessControlDescription">
                            {props.description ??
                                "Настройте группы и условия отображения объектов"}
                        </div>
                    </div>

                    <Button
                        type="primary"
                        size="sm"
                        className="accessSettingsButton"
                        onClick={() => setShowModal(true)}
                    >
                        {props.buttonLabel ?? "Настройка доступа"}
                    </Button>
                </div>
            </div>

            {showModal && (
                <div
                    className="modalArea"
                    onClick={(event) => {
                        if (event.target === event.currentTarget) setShowModal(false);
                    }}
                >
                    <div className="modalBlock">
                        <div className="modalList">
                            <div className="modalListHeader">
                                <div>
                                    <div className="modalListTitle">Правила доступа</div>
                                    <div className="modalListSubtitle">JSON access config</div>
                                </div>
                            </div>

                            <input
                                className="sideSearchInput"
                                placeholder="Поиск по названию или полю"
                                value={fieldSearch}
                                onChange={(event) => setFieldSearch(event.target.value)}
                            />

                            <div
                                className={`modalItem ${selectedId === GLOBAL_ACCESS_ID ? "selected" : ""
                                    }`}
                                onClick={() => selectLeftItem(GLOBAL_ACCESS_ID)}
                            >
                                <div className="modalItemTitle">Полный доступ</div>
                                <div className="modalItemInfo modalItemInfoLine">
                                    <span className="modalItemCondition">Условие: <b>1=1</b></span>
                                    <span className="modalItemCount">{config.fullAccessGroups.length} групп</span>
                                </div>
                            </div>

                            <div className="fieldList">
                                {filteredFields.map((item) => (
                                    <div
                                        key={item.id}
                                        className={`modalItem ${selectedId === item.id ? "selected" : ""
                                            }`}
                                        onClick={() => selectLeftItem(item.id)}
                                    >
                                        <div className="modalItemTitle">{item.title}</div>
                                        <div className="modalItemInfo modalItemInfoLine">
                                            <span className="modalItemCondition">Атрибут: <b>{item.field}</b></span>
                                            <span className="modalItemCount">{item.rules.length} правил</span>
                                        </div>
                                        {getFieldWarningsCount(item) > 0 && (
                                            <div className="modalItemMeta">
                                                <span className="warningPill">{getFieldWarningsCount(item)} warning</span>
                                            </div>
                                        )}
                                    </div>
                                ))}

                                <button className="addFieldButton" onClick={openAddField}>
                                    +
                                </button>
                            </div>

                            <div className="modalBottomActions">
                                <label className="jsonButton">
                                    Загрузить JSON
                                    <input
                                        type="file"
                                        accept="application/json"
                                        onChange={uploadJson}
                                    />
                                </label>

                                <button className="jsonButton" onClick={downloadJson}>
                                    Скачать JSON
                                </button>
                            </div>
                        </div>

                        <div className="modalRightPanel">
                            <div className="modalItemFullInfo">
                                {selectedId === GLOBAL_ACCESS_ID ? (
                                    <>
                                        <div className="rightHeader">
                                            <div>
                                                <div className="rightTitle">Полный доступ</div>
                                                <div className="rightField">Условие: 1=1</div>
                                            </div>

                                            <button
                                                className="smallButton"
                                                onClick={openAddGlobalGroup}
                                            >
                                                + Добавить группу
                                            </button>
                                        </div>

                                        <input
                                            className="groupSearchInput"
                                            placeholder="Поиск группы"
                                            value={groupSearch}
                                            onChange={(event) => setGroupSearch(event.target.value)}
                                        />

                                        <div className="rulesArea">
                                            {config.fullAccessGroups.length === 0 ? (
                                                <div className="emptyRules">
                                                    Группы полного доступа ещё не добавлены
                                                </div>
                                            ) : (
                                                config.fullAccessGroups.map((group, index) => {
                                                    if (!groupMatchesSearch(group)) return null;
                                                    const groupKey = makeGlobalGroupKey(index);

                                                    return (
                                                        <div
                                                            className={`groupRow ${selectedGroupKeys.includes(groupKey)
                                                                ? "selectedGroup"
                                                                : ""
                                                                }`}
                                                            key={`${group}_${index}`}
                                                        >
                                                            <input
                                                                type="checkbox"
                                                                className="selectCheckbox"
                                                                checked={selectedGroupKeys.includes(groupKey)}
                                                                onChange={() => toggleGroupSelect(groupKey)}
                                                            />

                                                            {renderGroupIdentity(group)}

                                                            <div className="groupActions">
                                                                <button
                                                                    className="miniIconButton"
                                                                    onClick={() =>
                                                                        openEditGlobalGroup(index, group)
                                                                    }
                                                                >
                                                                    <EditIcon />
                                                                </button>

                                                                <button
                                                                    className="miniIconButton danger"
                                                                    onClick={() =>
                                                                        setDialog({
                                                                            type: "deleteGlobalGroup",
                                                                            payload: {
                                                                                groupIndex: index,
                                                                            },
                                                                        })
                                                                    }
                                                                >
                                                                    <TrashIcon />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    );
                                                })
                                            )}
                                        </div>
                                    </>
                                ) : !selectedField ? (
                                    <div className="emptyRules">Empty</div>
                                ) : (
                                    <>
                                        <div className="rightHeader">
                                            <div>
                                                <div className="rightTitle">{selectedField.title}</div>
                                                <div className="rightField">
                                                    Атрибут: {selectedField.field}
                                                </div>
                                            </div>

                                            <div className="rightHeaderActions">
                                                <button className="iconButton" onClick={openEditField}>
                                                    <EditIcon />
                                                </button>

                                                <button
                                                    className="iconButton danger"
                                                    onClick={() => setDialog({ type: "deleteField" })}
                                                >
                                                    <TrashIcon />
                                                </button>
                                            </div>
                                        </div>

                                        <input
                                            className="groupSearchInput"
                                            placeholder="Поиск группы внутри правил"
                                            value={groupSearch}
                                            onChange={(event) => setGroupSearch(event.target.value)}
                                        />

                                        <div className="rulesArea">
                                            {selectedField.rules.length === 0 ? (
                                                <div className="emptyRules">
                                                    Правила ещё не добавлены
                                                </div>
                                            ) : (
                                                selectedField.rules.map((rule) => (
                                                    <div
                                                        className={`ruleCard ${selectedRuleIds.includes(rule.id)
                                                            ? "selectedRule"
                                                            : ""
                                                            }`}
                                                        key={rule.id}
                                                    >
                                                        <div className="ruleHeader">
                                                            <input
                                                                type="checkbox"
                                                                className="selectCheckbox"
                                                                checked={selectedRuleIds.includes(rule.id)}
                                                                onChange={() => toggleRuleSelect(rule.id)}
                                                            />

                                                            <div className="ruleInfo">
                                                                <div className="ruleLabel">
                                                                    Условие
                                                                    <span className={`operatorPill operator-${rule.operator}`}>
                                                                        {rule.isNot ? `NOT ${rule.operator}` : rule.operator}
                                                                    </span>
                                                                </div>
                                                                <div className="ruleValue">
                                                                    {buildRuleWhere(selectedField.field, rule)}
                                                                </div>
                                                                {getRuleWarnings(selectedField, rule).length > 0 && (
                                                                    <div className="ruleWarnings">
                                                                        {getRuleWarnings(selectedField, rule).map((warning) => (
                                                                            <span key={warning}>{warning}</span>
                                                                        ))}
                                                                    </div>
                                                                )}
                                                            </div>

                                                            <div className="ruleActions">
                                                                <button
                                                                    className="smallButton"
                                                                    onClick={() => openAddGroup(rule.id)}
                                                                >
                                                                    + группа
                                                                </button>

                                                                <button
                                                                    className="iconButton"
                                                                    onClick={() => openEditRule(rule)}
                                                                >
                                                                    <EditIcon />
                                                                </button>

                                                                <button
                                                                    className="iconButton danger"
                                                                    onClick={() =>
                                                                        setDialog({
                                                                            type: "deleteRule",
                                                                            payload: {
                                                                                ruleId: rule.id,
                                                                            },
                                                                        })
                                                                    }
                                                                >
                                                                    <TrashIcon />
                                                                </button>
                                                            </div>
                                                        </div>

                                                        <div className="groupsArea">
                                                            {rule.groups.length === 0 ? (
                                                                <div className="emptyMini">
                                                                    Группы не добавлены
                                                                </div>
                                                            ) : (
                                                                rule.groups.map((group, index) => {
                                                                    if (!groupMatchesSearch(group)) return null;

                                                                    const groupKey = makeGroupKey(rule.id, index);
                                                                    const isGroupLocked = selectedRuleIds.includes(rule.id);
                                                                    const isGroupSelected =
                                                                        isGroupLocked || selectedGroupKeys.includes(groupKey);

                                                                    return (
                                                                        <div
                                                                            className={`groupRow ${isGroupSelected ? "selectedGroup" : ""
                                                                                } ${isGroupLocked ? "lockedGroup" : ""}`}
                                                                            key={`${group}_${index}`}
                                                                        >
                                                                            <input
                                                                                type="checkbox"
                                                                                className="selectCheckbox"
                                                                                checked={isGroupSelected}
                                                                                disabled={isGroupLocked}
                                                                                title={
                                                                                    isGroupLocked
                                                                                        ? "Группа выбрана вместе с правилом"
                                                                                        : undefined
                                                                                }
                                                                                onChange={() =>
                                                                                    toggleGroupSelect(groupKey, isGroupLocked)
                                                                                }
                                                                            />

                                                                            {renderGroupIdentity(group)}

                                                                            <div className="groupActions">
                                                                                <button
                                                                                    className="miniIconButton"
                                                                                    onClick={() =>
                                                                                        openEditGroup(rule.id, index, group)
                                                                                    }
                                                                                >
                                                                                    <EditIcon />
                                                                                </button>

                                                                                <button
                                                                                    className="miniIconButton danger"
                                                                                    onClick={() =>
                                                                                        setDialog({
                                                                                            type: "deleteGroup",
                                                                                            payload: {
                                                                                                ruleId: rule.id,
                                                                                                groupIndex: index,
                                                                                            },
                                                                                        })
                                                                                    }
                                                                                >
                                                                                    <TrashIcon />
                                                                                </button>
                                                                            </div>
                                                                        </div>
                                                                    );
                                                                })
                                                            )}
                                                        </div>
                                                    </div>
                                                ))
                                            )}

                                            <button className="addRuleButton" onClick={openAddRule}>
                                                + Добавить правило
                                            </button>
                                        </div>
                                    </>
                                )}
                            </div>

                            <div className="globalSettingActions">
                                <div className="bottomAccessPanel">
                                    <div className="bottomSelectionActions">
                                        {selectedId !== GLOBAL_ACCESS_ID && (
                                            <button
                                                className="dangerButtonSmall"
                                                type="button"
                                                onClick={deleteSelectedRules}
                                                disabled={selectedRuleIds.length === 0}
                                            >
                                                Удалить {selectedRuleIds.length} правил
                                            </button>
                                        )}

                                        <button
                                            className="dangerButtonSmall"
                                            type="button"
                                            onClick={deleteSelectedGroups}
                                            disabled={selectedGroupsCount === 0}
                                        >
                                            Удалить {selectedGroupsCount} групп
                                        </button>
                                    </div>

                                    <span
                                        className={`saveState ${hasUnsavedChanges ? "changed" : ""}`}
                                    >
                                        {hasUnsavedChanges
                                            ? "Есть несохранённые изменения"
                                            : "Изменений нет"}
                                    </span>

                                    <button
                                        className="whereToggleButton"
                                        type="button"
                                        onClick={() => setShowWherePreview((value) => !value)}
                                    >
                                        {showWherePreview ? "Скрыть WHERE" : "Показать WHERE"}
                                    </button>
                                </div>

                                {showWherePreview && (
                                    <div className="bottomWherePreview">
                                        <div className="bottomWhereHeader">
                                            <span>Итоговый WHERE</span>
                                            <button type="button" onClick={copyConfigWherePreview}>
                                                Скопировать
                                            </button>
                                        </div>
                                        <pre>{buildConfigWherePreview()}</pre>
                                    </div>
                                )}

                                <div className="globalSettingButtons">
                                    <button
                                        className="cancelConfigButton"
                                        type="button"
                                        onClick={cancelConfigChanges}
                                        disabled={!hasUnsavedChanges}
                                    >
                                        Отменить
                                    </button>

                                    <button
                                        className="applyConfigButton"
                                        type="button"
                                        onClick={applyConfig}
                                        disabled={!hasUnsavedChanges}
                                    >
                                        Применить
                                    </button>
                                </div>
                            </div>
                        </div>
                    </div>

                    {dialog && (
                        <div className="dialogArea">
                            <div className="dialogBlock">
                                {(dialog.type === "addField" ||
                                    dialog.type === "editField") && (
                                        <>
                                            <div className="dialogTitle">
                                                {dialog.type === "addField"
                                                    ? "Добавить столбец"
                                                    : "Редактировать столбец"}
                                            </div>

                                            <input
                                                className="dialogInput"
                                                placeholder="Название"
                                                value={formTitle}
                                                onChange={(e) => setFormTitle(e.target.value)}
                                            />

                                            <input
                                                className="dialogInput"
                                                placeholder="Поле"
                                                value={formField}
                                                onChange={(e) => setFormField(e.target.value)}
                                            />

                                            {dialog.type === "addField" && (
                                                <div className="optionalRuleBlock">
                                                    <div className="optionalRuleTitle">Первое правило</div>
                                                    {renderRuleForm()}
                                                </div>
                                            )}

                                            <div className="dialogActions">
                                                <button onClick={() => setDialog(null)}>Отмена</button>
                                                <button onClick={saveField}>Сохранить</button>
                                            </div>
                                        </>
                                    )}

                                {dialog.type === "deleteField" && (
                                    <>
                                        <div className="dialogTitle">Удалить столбец?</div>
                                        <div className="dialogText">
                                            Все правила внутри него тоже будут удалены.
                                        </div>

                                        <div className="dialogActions">
                                            <button onClick={() => setDialog(null)}>Отмена</button>
                                            <button className="dangerButton" onClick={deleteField}>
                                                Удалить
                                            </button>
                                        </div>
                                    </>
                                )}

                                {(dialog.type === "addRule" || dialog.type === "editRule") && (
                                    <>
                                        <div className="dialogTitle">
                                            {dialog.type === "addRule"
                                                ? "Добавить правило"
                                                : "Редактировать правило"}
                                        </div>

                                        {renderRuleForm()}

                                        <div className="dialogActions">
                                            <button onClick={() => setDialog(null)}>Отмена</button>
                                            <button onClick={saveRule}>Сохранить</button>
                                        </div>
                                    </>
                                )}

                                {dialog.type === "deleteRule" && (
                                    <>
                                        <div className="dialogTitle">Удалить правило?</div>
                                        <div className="dialogText">
                                            Группы внутри этого правила тоже будут удалены.
                                        </div>

                                        <div className="dialogActions">
                                            <button onClick={() => setDialog(null)}>Отмена</button>
                                            <button className="dangerButton" onClick={deleteRule}>
                                                Удалить
                                            </button>
                                        </div>
                                    </>
                                )}

                                {(dialog.type === "addGroup" ||
                                    dialog.type === "editGroup") && (
                                        <>
                                            <div className="dialogTitle">
                                                {dialog.type === "addGroup"
                                                    ? "Добавить группу"
                                                    : "Редактировать группу"}
                                            </div>

                                            <input
                                                className="dialogInput"
                                                placeholder="Группа"
                                                value={formGroup}
                                                onChange={(e) => setFormGroup(e.target.value)}
                                            />

                                            <div className="dialogActions">
                                                <button onClick={() => setDialog(null)}>Отмена</button>
                                                <button onClick={saveGroup}>Сохранить</button>
                                            </div>
                                        </>
                                    )}

                                {dialog.type === "deleteGroup" && (
                                    <>
                                        <div className="dialogTitle">Удалить группу?</div>
                                        <div className="dialogText">
                                            Группа будет удалена только из этого правила.
                                        </div>

                                        <div className="dialogActions">
                                            <button onClick={() => setDialog(null)}>Отмена</button>
                                            <button className="dangerButton" onClick={deleteGroup}>
                                                Удалить
                                            </button>
                                        </div>
                                    </>
                                )}

                                {(dialog.type === "addGlobalGroup" ||
                                    dialog.type === "editGlobalGroup") && (
                                        <>
                                            <div className="dialogTitle">
                                                {dialog.type === "addGlobalGroup"
                                                    ? "Добавить группу полного доступа"
                                                    : "Редактировать группу полного доступа"}
                                            </div>

                                            <input
                                                className="dialogInput"
                                                placeholder="Группа"
                                                value={formGroup}
                                                onChange={(e) => setFormGroup(e.target.value)}
                                            />

                                            <div className="dialogActions">
                                                <button onClick={() => setDialog(null)}>Отмена</button>
                                                <button onClick={saveGlobalGroup}>Сохранить</button>
                                            </div>
                                        </>
                                    )}

                                {dialog.type === "deleteGlobalGroup" && (
                                    <>
                                        <div className="dialogTitle">
                                            Удалить группу полного доступа?
                                        </div>
                                        <div className="dialogText">
                                            Эта группа больше не будет получать доступ ко всем данным.
                                        </div>

                                        <div className="dialogActions">
                                            <button onClick={() => setDialog(null)}>Отмена</button>
                                            <button
                                                className="dangerButton"
                                                onClick={deleteGlobalGroup}
                                            >
                                                Удалить
                                            </button>
                                        </div>
                                    </>
                                )}
                            </div>
                        </div>
                    )}
                </div>
            )}
        </div>
    );
}
