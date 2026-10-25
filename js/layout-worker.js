// Web Worker: offloads layout calculation from the main thread.
// Runs as a module worker (new Worker(..., { type: 'module' })).

import { LayoutEngine } from './layout-engine.js?v=20261024-175-2';
import {
    buildElkGraph,
    elkGraphToPositions,
    loadElkFromSource,
} from './elk-layout.js?v=20261024-175-2';

const engine = new LayoutEngine();
let elkPromise = null;

// Fetch and evaluate the vendored ELK bundle on first use of the ELK layout only
function getElk() {
    if (!elkPromise) {
        elkPromise = fetch(new URL('../vendor/elkjs/elk.bundled.js?v=0.12.0', import.meta.url))
            .then(response => {
                if (!response.ok) throw new Error(`HTTP ${response.status} loading ELK`);
                return response.text();
            })
            .then(source => new (loadElkFromSource(source))());
        // Let a later request retry after a failed load
        elkPromise.catch(() => {
            elkPromise = null;
        });
    }
    return elkPromise;
}

function applySettings(payload, layoutType) {
    engine.setSpacing(payload.spacing);
    engine.setLayoutType(layoutType);
    engine.setRenderSettings(payload.settings);
}

async function layout(id, payload) {
    let fallback = null;
    if (payload.layoutType === 'elk') {
        try {
            // Build the graph before awaiting: another message may reconfigure the engine
            applySettings(payload, 'elk');
            const graph = buildElkGraph(
                payload.tableNames,
                payload.tablesData,
                payload.groups,
                engine
            );
            const elk = await getElk();
            self.postMessage({ id, positions: elkGraphToPositions(await elk.layout(graph)) });
            return;
        } catch (error) {
            // Fall back to the built-in hierarchical layout rather than no diagram
            fallback = error?.message || String(error);
        }
    }
    applySettings(payload, fallback ? 'hierarchical' : payload.layoutType);
    const positions = engine.calculatePositions(
        payload.tableNames,
        payload.tablesData,
        payload.groups
    );
    self.postMessage({ id, positions, fallback });
}

// Reply with an error rather than let a throw become an unhandled rejection,
// which would not fire Worker.onerror and would leave the request pending
self.onmessage = async ({ data: { id, payload } }) => {
    try {
        await layout(id, payload);
    } catch (error) {
        self.postMessage({ id, error: error?.message || String(error) });
    }
};
