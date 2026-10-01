// Web Worker: offloads layout calculation from the main thread.
// Runs as a module worker (new Worker(..., { type: 'module' })).

import { LayoutEngine } from './layout-engine.js?v=20261001-32';

const engine = new LayoutEngine();

self.onmessage = ({ data: { id, payload } }) => {
    engine.setSpacing(payload.spacing);
    engine.setLayoutType(payload.layoutType);
    engine.setRenderSettings(payload.settings);
    const positions = engine.calculatePositions(
        payload.tableNames,
        payload.tablesData,
        payload.groups,
    );
    self.postMessage({ id, positions });
};
