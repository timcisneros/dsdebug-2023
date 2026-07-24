const CAPTURE_FORMAT = 'dsdebug.clm-designer-presentation';
const CAPTURE_VERSION = 1;

const presentationWrapperKeys = [
    'd',
    'data',
    'result',
    'value',
    'response',
    'designerPresentation',
    'presentation',
];

const unmodeledDisplayNames = [
    'Add Party',
    'Agreement Analysis',
    'Agreement Insights',
    'Edit Party',
    'Find Party',
    'Sync Documents with External System',
    'Use AI Data Insights',
    'Use DocuSign AI',
    'Update Obligation Values',
    'Use Obligation Data',
    'Maestro Workflow',
];

const isObject = (value) =>
    value !== null &&
    typeof value === 'object' &&
    !Array.isArray(value);

const parseJsonString = (value) => {
    if (typeof value !== 'string') return value;
    try {
        return JSON.parse(value);
    } catch {
        return value;
    }
};

const getActivityModel = (activity) => {
    if (!isObject(activity)) return null;
    const model = parseJsonString(activity.model);
    return isObject(model) ? model : null;
};

const isPresentation = (value) => {
    if (!isObject(value) || !isObject(value.activities)) {
        return false;
    }

    return Object.values(value.activities).some(
        (activity) => getActivityModel(activity) !== null
    );
};

export const findDesignerPresentation = (payload) => {
    const queue = [{ path: '$', value: parseJsonString(payload) }];
    const visited = new Set();

    while (queue.length > 0) {
        const candidate = queue.shift();
        if (!isObject(candidate.value) || visited.has(candidate.value)) {
            continue;
        }
        visited.add(candidate.value);

        if (isPresentation(candidate.value)) {
            return candidate;
        }

        for (const key of presentationWrapperKeys) {
            if (!Object.hasOwn(candidate.value, key)) continue;
            queue.push({
                path: `${candidate.path}.${key}`,
                value: parseJsonString(candidate.value[key]),
            });
        }
    }

    throw new Error(
        'No designer presentation containing activities with models was found.'
    );
};

const addLabel = (labels, value) => {
    if (typeof value === 'string' && value.trim() !== '') {
        labels.add(value.trim());
    }
};

const getActivityLabels = (activityName, activity, model) => {
    const labels = new Set([activityName]);
    addLabel(labels, activity.displayName);
    addLabel(labels, activity.name);
    addLabel(labels, activity.title);
    addLabel(labels, model.displayName);
    addLabel(labels, model.title);
    addLabel(labels, model.name);
    addLabel(labels, model.displayName?.value);
    addLabel(labels, model.title?.value);
    addLabel(labels, model.name?.value);
    addLabel(labels, model.attrs?.text?.text);
    return [...labels];
};

const normalizeLabel = (value) =>
    value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const getSerializedFields = (model) =>
    Object.entries(model)
        .filter(
            ([, value]) =>
                isObject(value) && typeof value.type === 'string'
        )
        .map(([property, value]) => ({
            property,
            schemaType: value.type,
        }))
        .sort((left, right) =>
            left.property.localeCompare(right.property)
        );

const findSensitiveIndicators = (value) => {
    const indicators = [];
    const seen = new Set();

    const inspect = (candidate, path) => {
        if (
            candidate === null ||
            candidate === undefined ||
            seen.has(candidate)
        ) {
            return;
        }
        if (typeof candidate === 'string') {
            if (
                /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(candidate.trim())
            ) {
                indicators.push({ path, category: 'email' });
            }
            if (/^https?:\/\/\S+[?&][^=\s]+=/i.test(candidate)) {
                indicators.push({
                    path,
                    category: 'url-with-query',
                });
            }
            return;
        }
        if (typeof candidate !== 'object') return;

        seen.add(candidate);
        for (const [key, child] of Object.entries(candidate)) {
            const childPath = `${path}.${key}`;
            if (
                /^(authorization|access.?token|refresh.?token|password|cookie|session)$/i.test(
                    key
                ) &&
                child !== null &&
                child !== ''
            ) {
                indicators.push({
                    path: childPath,
                    category: 'credential-like-key',
                });
            }
            inspect(child, childPath);
        }
    };

    inspect(value, '$');
    return indicators;
};

export const createDesignerPresentationCapture = (payload) => {
    const { path: sourcePath, value: presentation } =
        findDesignerPresentation(payload);
    const activities = {};
    const warnings = [];

    for (const [activityName, activity] of Object.entries(
        presentation.activities
    )) {
        const model = getActivityModel(activity);
        if (!model) {
            warnings.push({
                activityName,
                code: 'missing-model',
            });
            continue;
        }

        if (
            typeof model.activityName === 'string' &&
            model.activityName !== activityName
        ) {
            warnings.push({
                activityName,
                modelActivityName: model.activityName,
                code: 'activity-name-mismatch',
            });
        }

        activities[activityName] = {
            model,
            ...(Object.hasOwn(activity, 'outputs')
                ? { outputs: parseJsonString(activity.outputs) }
                : {}),
        };
    }

    if (Object.keys(activities).length === 0) {
        throw new Error(
            'The designer presentation did not contain any usable activity models.'
        );
    }

    const capture = {
        format: CAPTURE_FORMAT,
        version: CAPTURE_VERSION,
        sourcePath,
        activities,
    };

    return {
        capture,
        warnings,
        sensitiveIndicators: findSensitiveIndicators(capture),
    };
};

export const summarizeDesignerPresentationCapture = (capture) => {
    if (
        !isObject(capture) ||
        capture.format !== CAPTURE_FORMAT ||
        capture.version !== CAPTURE_VERSION ||
        !isObject(capture.activities)
    ) {
        throw new Error(
            'The input is not a supported DSDebug designer-presentation capture.'
        );
    }

    const activities = Object.entries(capture.activities)
        .map(([activityName, activity]) => {
            const model = activity?.model;
            if (!isObject(model)) {
                throw new Error(
                    `Activity ${activityName} does not contain an object model.`
                );
            }
            return {
                activityName,
                labels: getActivityLabels(
                    activityName,
                    activity,
                    model
                ),
                fields: getSerializedFields(model),
                hasOutputs: Object.hasOwn(activity, 'outputs'),
            };
        })
        .sort((left, right) =>
            left.activityName.localeCompare(right.activityName)
        );

    const byLabel = new Map();
    for (const activity of activities) {
        for (const label of activity.labels) {
            const normalized = normalizeLabel(label);
            const matches = byLabel.get(normalized) || [];
            matches.push(activity);
            byLabel.set(normalized, matches);
        }
    }

    const targetMatches = unmodeledDisplayNames.map((displayName) => {
        const matches =
            byLabel.get(normalizeLabel(displayName)) || [];
        return {
            displayName,
            matches: matches.map((activity) => ({
                activityName: activity.activityName,
                fields: activity.fields,
                hasOutputs: activity.hasOutputs,
            })),
        };
    });

    return {
        activityCount: activities.length,
        activities,
        targetMatches,
        matchedTargetCount: targetMatches.filter(
            ({ matches }) => matches.length > 0
        ).length,
        unmatchedTargets: targetMatches
            .filter(({ matches }) => matches.length === 0)
            .map(({ displayName }) => displayName),
    };
};

export const designerPresentationCaptureFormat = {
    name: CAPTURE_FORMAT,
    version: CAPTURE_VERSION,
};
