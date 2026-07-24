const supportedKinds = new Set([
    'document',
    'folder',
    'form',
    'docLauncherForm',
    'documentAttribute',
    'metadataGroup',
    'metadataField',
    'esignatureTemplate',
    'workflow',
    'workflowVariable',
    'participant',
    'taskGroup',
    'group',
]);

const isSafeCatalogUrl = (url) =>
    url.protocol === 'https:' ||
    (url.protocol === 'http:' &&
        ['localhost', '127.0.0.1', '::1'].includes(url.hostname));

export const normalizeCatalogItems = (payload) => {
    const items = Array.isArray(payload) ? payload : payload?.items;
    if (!Array.isArray(items)) {
        throw new Error('The catalog response must contain an items array.');
    }
    return items.slice(0, 100).map((item, index) => {
        if (
            !item ||
            typeof item !== 'object' ||
            typeof item.label !== 'string' ||
            !Object.hasOwn(item, 'reference')
        ) {
            throw new Error(
                `Catalog item ${index + 1} must contain label and reference.`
            );
        }
        return {
            label: item.label,
            reference: item.reference,
        };
    });
};

export const fetchClmCatalog = async ({
    kind,
    query = '',
    environment = process.env,
    fetchImplementation = fetch,
}) => {
    if (!supportedKinds.has(kind)) {
        throw new Error(`Unsupported CLM catalog kind: ${kind}`);
    }
    const browserUrl =
        environment.DSDEBUG_CLM_CATALOG_BROWSER_URL;
    if (browserUrl) {
        const browserResult = await fetchClmBrowserCatalog({
            kind,
            query,
            debugUrl: browserUrl,
            fetchImplementation,
        });
        if (browserResult.supported) {
            return {
                configured: true,
                source: 'authenticated-browser',
                items: browserResult.items,
            };
        }
    }

    const configuredUrl = environment.DSDEBUG_CLM_CATALOG_URL;
    if (!configuredUrl) {
        return {
            configured: false,
            items: [],
        };
    }

    const url = new URL(configuredUrl);
    if (!isSafeCatalogUrl(url)) {
        throw new Error(
            'DSDEBUG_CLM_CATALOG_URL must use HTTPS (HTTP is allowed only for localhost).'
        );
    }
    url.searchParams.set('kind', kind);
    if (query) url.searchParams.set('query', query);

    const headers = { Accept: 'application/json' };
    if (environment.DSDEBUG_CLM_CATALOG_TOKEN) {
        headers.Authorization =
            `Bearer ${environment.DSDEBUG_CLM_CATALOG_TOKEN}`;
    }

    const response = await fetchImplementation(url, {
        method: 'GET',
        headers,
        signal: AbortSignal.timeout(10000),
    });
    if (!response.ok) {
        throw new Error(
            `CLM catalog request failed with status ${response.status}.`
        );
    }

    return {
        configured: true,
        items: normalizeCatalogItems(await response.json()),
    };
};

export { supportedKinds };
import { fetchClmBrowserCatalog } from './clmBrowserCatalog.js';
