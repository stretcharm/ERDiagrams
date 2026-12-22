// State Management for ER Diagram Viewer

import { deepClone, saveToStorage, loadFromStorage } from './utils.js?v=20261222-201';
import { CONFIG, DEFAULT_SETTINGS } from './config.js?v=20261222-201';

// The part of the settings a diagram's own `settings:` block can override
const pickDisplayPrefs = ({ isDetailedView, columnDisplayMode, maxVisibleColumns }) => ({
    isDetailedView,
    columnDisplayMode,
    maxVisibleColumns,
});

/**
 * State Manager class with observer pattern and history tracking
 */
export class StateManager {
    constructor() {
        this.state = {
            // Diagram data
            tables: [],
            relationships: [],
            tableGroups: [],

            // View settings
            zoom: CONFIG.CANVAS.DEFAULT_ZOOM,
            pan: { x: 0, y: 0 },

            // User preferences
            settings: { ...DEFAULT_SETTINGS },
            // The user's own display settings; `settings` holds those in effect, which the
            // open diagram's YAML may override
            displayPrefs: pickDisplayPrefs(DEFAULT_SETTINGS),

            // UI state
            selectedTable: null,
            selectedRelationship: null,
            highlightedTables: [],
            searchQuery: '',

            // Data
            yamlData: null,
            tablePositions: {},
            collapsedGroups: {},

            // Focus/solo mode
            focusedGroup: null,
            preFocusTransform: null,
            preFocusPositions: null,

            // Dimensions cache
            tableDimensions: new Map(),
        };

        // Observer pattern
        this.observers = [];

        // History tracking for undo/redo
        this.history = [];
        this.historyIndex = -1;
        this.maxHistorySize = 50;

        // Auto-save state
        this.autoSaveEnabled = true;
        this.lastSaveTime = null;

        this.init();
        this.clearHistory();
    }

    /**
     * Initialize state manager
     */
    init() {
        // Load saved state from localStorage
        this.loadState();

        // Set up auto-save
        if (this.autoSaveEnabled) {
            setInterval(() => this.autoSave(), 30000); // Auto-save every 30 seconds
        }

        // Handle page unload
        window.addEventListener('beforeunload', () => {
            if (this.autoSaveEnabled) {
                this.saveState();
            }
        });
    }

    /**
     * Get current state
     * @returns {Object} Current state
     */
    getState() {
        return deepClone(this.state);
    }

    /**
     * Get specific state property
     * @param {string} path - Dot-notation path to property
     * @returns {*} Property value
     */
    get(path) {
        const parts = path.split('.');
        let value = this.state;
        for (const part of parts) {
            value = value?.[part];
            if (value === undefined) return undefined;
        }
        return deepClone(value);
    }

    /**
     * Set state and notify observers
     * @param {Object|string} updates - State updates or path
     * @param {*} value - Value if path is provided
     * @param {boolean} saveHistory - Whether to record an undo step (only changes to yamlData or
     *                                tablePositions are recorded; view changes like zoom/pan never are)
     */
    setState(updates, value = undefined, saveHistory = true) {
        // Handle dot-notation path
        const isPath = typeof updates === 'string';
        if (isPath) {
            const path = updates;
            updates = {};
            const parts = path.split('.');
            let current = updates;
            for (let i = 0; i < parts.length - 1; i++) {
                current[parts[i]] = {};
                current = current[parts[i]];
            }
            current[parts[parts.length - 1]] = value;
        }

        // Deep merge updates into state
        this.state = this.deepMerge(this.state, updates);

        // Map-like keys passed as a whole object are replaced, not merged, so removed entries
        // don't linger (dot-path updates still merge a single entry)
        if (!isPath) {
            for (const key of ['tablePositions', 'collapsedGroups']) {
                if (updates[key] instanceof Object) this.state[key] = { ...updates[key] };
            }
        }

        // Record an undo step for edits that matter (YAML text, table positions)
        if (saveHistory && ('yamlData' in updates || 'tablePositions' in updates)) {
            this.saveToHistory();
        }

        // Notify all observers
        this.notifyObservers(updates);

        // Auto-save if enabled
        if (this.autoSaveEnabled && saveHistory) {
            this.scheduleAutoSave();
        }
    }

    /**
     * Deep merge two objects
     * @param {Object} target - Target object
     * @param {Object} source - Source object
     * @returns {Object} Merged object
     */
    deepMerge(target, source) {
        const result = { ...target };
        for (const key in source) {
            if (source[key] instanceof Object && !Array.isArray(source[key])) {
                result[key] = this.deepMerge(result[key] || {}, source[key]);
            } else {
                result[key] = source[key];
            }
        }
        return result;
    }

    /**
     * Subscribe to state changes
     * @param {Function} callback - Callback function
     * @returns {Function} Unsubscribe function
     */
    subscribe(callback) {
        this.observers.push(callback);
        return () => {
            this.observers = this.observers.filter(observer => observer !== callback);
        };
    }

    /**
     * Notify all observers of state change
     * @param {Object} updates - What was updated
     */
    notifyObservers(updates) {
        this.observers.forEach(callback => {
            try {
                callback(this.state, updates);
            } catch (error) {
                console.error('Error in observer callback:', error);
            }
        });
    }

    /**
     * Snapshot only the fields undo/redo restores
     * @returns {{yamlData: (string|null), tablePositions: Object}} Snapshot
     */
    _historySnapshot() {
        const tablePositions = {};
        for (const [name, pos] of Object.entries(this.state.tablePositions || {})) {
            tablePositions[name] = { ...pos };
        }
        return { yamlData: this.state.yamlData, tablePositions };
    }

    /**
     * Restore a history snapshot into state
     * @param {{yamlData: (string|null), tablePositions: Object}} snapshot - Snapshot to restore
     */
    _restoreSnapshot(snapshot) {
        const tablePositions = {};
        for (const [name, pos] of Object.entries(snapshot.tablePositions)) {
            tablePositions[name] = { ...pos };
        }
        this.state.yamlData = snapshot.yamlData;
        this.state.tablePositions = tablePositions;
    }

    /**
     * Save current state (post-change) to history
     */
    saveToHistory() {
        const snapshot = this._historySnapshot();

        // Skip no-op changes (e.g. a click without movement) so they don't truncate the redo branch
        const current = this.history[this.historyIndex];
        if (
            current &&
            current.yamlData === snapshot.yamlData &&
            JSON.stringify(current.tablePositions) === JSON.stringify(snapshot.tablePositions)
        ) {
            return;
        }

        // Remove any history after current index
        this.history = this.history.slice(0, this.historyIndex + 1);

        this.history.push(snapshot);

        // Limit history size
        if (this.history.length > this.maxHistorySize) {
            this.history.shift();
        }
        this.historyIndex = this.history.length - 1;
    }

    /**
     * Undo last change
     * @returns {boolean} Success status
     */
    undo() {
        if (this.historyIndex > 0) {
            // Never undo past the first YAML load to an empty diagram (it would autosave empty state)
            if (this.state.yamlData && !this.history[this.historyIndex - 1].yamlData) {
                return false;
            }
            this.historyIndex--;
            this._restoreSnapshot(this.history[this.historyIndex]);
            this.notifyObservers({ action: 'undo' });
            return true;
        }
        return false;
    }

    /**
     * Redo last undone change
     * @returns {boolean} Success status
     */
    redo() {
        if (this.historyIndex < this.history.length - 1) {
            this.historyIndex++;
            this._restoreSnapshot(this.history[this.historyIndex]);
            this.notifyObservers({ action: 'redo' });
            return true;
        }
        return false;
    }

    /**
     * Check if undo is available
     * @returns {boolean} True if can undo
     */
    canUndo() {
        return this.historyIndex > 0;
    }

    /**
     * Check if redo is available
     * @returns {boolean} True if can redo
     */
    canRedo() {
        return this.historyIndex < this.history.length - 1;
    }

    /**
     * Clear history
     */
    clearHistory() {
        this.history = [this._historySnapshot()];
        this.historyIndex = 0;
    }

    /**
     * Save state to localStorage
     * @returns {boolean} Success status
     */
    saveState() {
        try {
            const stateToSave = {
                settings: this.state.settings,
                displayPrefs: this.state.displayPrefs,
                // While a group is focused, tablePositions holds its temporary layout
                tablePositions: this.state.preFocusPositions || this.state.tablePositions,
                yamlData: this.state.yamlData,
                zoom: this.state.zoom,
                pan: this.state.pan,
                collapsedGroups: this.state.collapsedGroups,
            };

            if (!saveToStorage(CONFIG.STORAGE.SETTINGS, stateToSave)) {
                this.notifyObservers({ action: 'saveFailed' });
                return false;
            }
            this.lastSaveTime = Date.now();
            return true;
        } catch (error) {
            console.error('Error saving state:', error);
            return false;
        }
    }

    /**
     * Load state from localStorage
     * @returns {boolean} Success status
     */
    loadState() {
        try {
            const savedState = loadFromStorage(CONFIG.STORAGE.SETTINGS);
            if (savedState) {
                const mergedSettings = {
                    ...DEFAULT_SETTINGS,
                    ...(savedState.settings || {}),
                };

                this.setState(
                    {
                        settings: mergedSettings,
                        displayPrefs: savedState.displayPrefs || pickDisplayPrefs(mergedSettings),
                        tablePositions: savedState.tablePositions || {},
                        yamlData: savedState.yamlData || null,
                        zoom: savedState.zoom || CONFIG.CANVAS.DEFAULT_ZOOM,
                        pan: savedState.pan || { x: 0, y: 0 },
                        collapsedGroups: savedState.collapsedGroups || {},
                    },
                    null,
                    false
                ); // Don't save to history when loading
                return true;
            }
            return false;
        } catch (error) {
            console.error('Error loading state:', error);
            return false;
        }
    }

    /**
     * Clear saved state
     */
    clearSavedState() {
        localStorage.removeItem(CONFIG.STORAGE.SETTINGS);
    }

    /**
     * Auto-save with debouncing
     */
    scheduleAutoSave() {
        if (this.autoSaveTimeout) {
            clearTimeout(this.autoSaveTimeout);
        }
        this.autoSaveTimeout = setTimeout(() => {
            this.autoSave();
        }, 1000); // Wait 1 second after last change
    }

    /**
     * Perform auto-save
     */
    autoSave() {
        if (!this.autoSaveEnabled) return;

        this.saveState();
    }

    /**
     * Enable or disable auto-save
     * @param {boolean} enabled - Enable status
     */
    setAutoSave(enabled) {
        this.autoSaveEnabled = enabled;
        if (enabled) {
            this.autoSave();
        }
    }

    /**
     * Reset state to defaults
     */
    reset() {
        this.state = {
            tables: [],
            relationships: [],
            tableGroups: [],
            zoom: CONFIG.CANVAS.DEFAULT_ZOOM,
            pan: { x: 0, y: 0 },
            settings: { ...DEFAULT_SETTINGS },
            displayPrefs: pickDisplayPrefs(DEFAULT_SETTINGS),
            selectedTable: null,
            selectedRelationship: null,
            highlightedTables: [],
            searchQuery: '',
            yamlData: null,
            tablePositions: {},
            focusedGroup: null,
            preFocusTransform: null,
            preFocusPositions: null,
            collapsedGroups: {},
            tableDimensions: new Map(),
        };

        this.clearHistory();
        this.notifyObservers({ action: 'reset' });
    }

    /**
     * Export current state as JSON
     * @returns {string} JSON string of state
     */
    exportState() {
        const exportData = {
            version: '1.0.0',
            timestamp: new Date().toISOString(),
            state: {
                tables: this.state.tables,
                relationships: this.state.relationships,
                tableGroups: this.state.tableGroups,
                tablePositions: this.state.tablePositions,
                settings: this.state.settings,
                yamlData: this.state.yamlData,
            },
        };
        return JSON.stringify(exportData, null, 2);
    }

    /**
     * Import state from JSON
     * @param {string} jsonString - JSON string to import
     * @returns {boolean} Success status
     */
    importState(jsonString) {
        try {
            const importData = JSON.parse(jsonString);

            if (importData.version && importData.state) {
                this.setState(importData.state, null, true);
                return true;
            }
            return false;
        } catch (error) {
            console.error('Error importing state:', error);
            return false;
        }
    }

    /**
     * Get statistics about current diagram
     * @returns {Object} Statistics
     */
    getStatistics() {
        return {
            tableCount: this.state.tables.length,
            relationshipCount: this.state.relationships.length,
            groupCount: this.state.tableGroups.length,
            totalColumns: this.state.tables.reduce((sum, table) => {
                return sum + (table.data?.columns?.length || 0);
            }, 0),
            primaryKeys: this.state.tables.reduce((sum, table) => {
                return sum + (table.data?.columns?.filter(col => col.primary_key)?.length || 0);
            }, 0),
            foreignKeys: this.state.relationships.length,
            historySize: this.history.length,
            canUndo: this.canUndo(),
            canRedo: this.canRedo(),
            lastSaved: this.lastSaveTime ? new Date(this.lastSaveTime).toLocaleString() : 'Never',
        };
    }
}

// Create singleton instance
export const stateManager = new StateManager();
