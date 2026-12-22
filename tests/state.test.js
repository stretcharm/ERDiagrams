// Test Suite for StateManager undo/redo history

import { StateManager } from '../js/state.js';

describe('StateManager history', () => {
    let sm;

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        sm = new StateManager();
        sm.autoSaveEnabled = false;
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('view-only changes do not create history entries', () => {
        sm.setState({ zoom: 1.5 });
        sm.setState({ pan: { x: 10, y: 20 } });
        sm.setState({ settings: { theme: 'dark' } });
        sm.setState({ selectedTable: 'users' });

        expect(sm.history).toHaveLength(1);
        expect(sm.canUndo()).toBe(false);
    });

    test('table position changes create history entries', () => {
        sm.setState({ tablePositions: { users: { x: 0, y: 0 } } });
        sm.setState({ tablePositions: { users: { x: 50, y: 60 } } });

        expect(sm.history).toHaveLength(3);
        expect(sm.canUndo()).toBe(true);
    });

    test('undo and redo restore table positions', () => {
        sm.setState({ tablePositions: { users: { x: 0, y: 0 } } });
        sm.setState({ tablePositions: { users: { x: 50, y: 60 } } });

        expect(sm.undo()).toBe(true);
        expect(sm.state.tablePositions.users).toEqual({ x: 0, y: 0 });

        expect(sm.redo()).toBe(true);
        expect(sm.state.tablePositions.users).toEqual({ x: 50, y: 60 });
        expect(sm.redo()).toBe(false);
    });

    test('undo and redo restore yamlData and leave zoom/pan untouched', () => {
        sm.setState({ yamlData: 'tables: {a: {}}' });
        sm.setState({ yamlData: 'tables: {b: {}}' });
        sm.setState({ zoom: 2, pan: { x: 5, y: 5 } });

        sm.undo();
        expect(sm.state.yamlData).toBe('tables: {a: {}}');
        expect(sm.state.zoom).toBe(2);
        expect(sm.state.pan).toEqual({ x: 5, y: 5 });

        sm.redo();
        expect(sm.state.yamlData).toBe('tables: {b: {}}');
    });

    test('undo notifies observers with the undo action', () => {
        sm.setState({ tablePositions: { users: { x: 1, y: 1 } } });
        const observer = jest.fn();
        sm.subscribe(observer);

        sm.undo();

        expect(observer).toHaveBeenCalledWith(expect.anything(), { action: 'undo' });
    });

    test('a new change after undo discards the redo branch', () => {
        sm.setState({ tablePositions: { users: { x: 1, y: 1 } } });
        sm.setState({ tablePositions: { users: { x: 2, y: 2 } } });
        sm.undo();
        sm.setState({ tablePositions: { users: { x: 3, y: 3 } } });

        expect(sm.canRedo()).toBe(false);
        sm.undo();
        expect(sm.state.tablePositions.users).toEqual({ x: 1, y: 1 });
    });

    test('saveHistory=false skips recording', () => {
        sm.setState({ tablePositions: { users: { x: 1, y: 1 } } }, undefined, false);

        expect(sm.history).toHaveLength(1);
    });

    test('history is capped at maxHistorySize', () => {
        for (let i = 0; i < 80; i++) {
            sm.setState({ tablePositions: { users: { x: i, y: 0 } } });
        }

        expect(sm.history).toHaveLength(sm.maxHistorySize);
        expect(sm.historyIndex).toBe(sm.maxHistorySize - 1);
    });

    test('snapshots are not aliased to live state', () => {
        sm.setState({ tablePositions: { users: { x: 1, y: 1 } } });
        sm.state.tablePositions.users.x = 999;
        sm.setState({ tablePositions: { users: { x: 2, y: 2 } } });
        sm.undo();

        expect(sm.state.tablePositions.users).toEqual({ x: 1, y: 1 });
    });

    test('undo refuses to go back to an empty baseline once YAML is loaded', () => {
        sm.setState({ yamlData: 'tables: {a: {}}' });

        expect(sm.undo()).toBe(false);
        expect(sm.state.yamlData).toBe('tables: {a: {}}');
    });

    test('re-saving unchanged positions does not truncate the redo branch', () => {
        sm.setState({ tablePositions: { a: { x: 1, y: 1 } } });
        sm.setState({ tablePositions: { a: { x: 2, y: 2 } } });
        sm.undo();

        sm.setState({ tablePositions: { a: { x: 1, y: 1 } } });

        expect(sm.canRedo()).toBe(true);
        sm.redo();
        expect(sm.state.tablePositions.a).toEqual({ x: 2, y: 2 });
    });
});

describe('StateManager saveState failure', () => {
    let sm;

    beforeEach(() => {
        localStorage.clear();
        sm = new StateManager();
        sm.autoSaveEnabled = false;
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    test('returns false, keeps lastSaveTime and notifies observers when storage throws', () => {
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        const observer = jest.fn();
        sm.subscribe(observer);

        expect(sm.saveState()).toBe(false);
        expect(sm.lastSaveTime).toBeNull();
        expect(observer).toHaveBeenCalledWith(expect.anything(), { action: 'saveFailed' });
    });

    test('returns true and sets lastSaveTime on success', () => {
        expect(sm.saveState()).toBe(true);
        expect(sm.lastSaveTime).not.toBeNull();
    });
});

describe('StateManager map replacement', () => {
    let sm;

    beforeEach(() => {
        localStorage.clear();
        sm = new StateManager();
        sm.autoSaveEnabled = false;
    });

    test('setting tablePositions drops tables no longer present', () => {
        sm.setState({ tablePositions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } });
        sm.setState({ tablePositions: { c: { x: 3, y: 3 } } });

        expect(Object.keys(sm.get('tablePositions'))).toEqual(['c']);
    });

    test('setting collapsedGroups replaces the map', () => {
        sm.setState({ collapsedGroups: { g1: true, g2: true } });
        sm.setState({ collapsedGroups: { g2: false } });

        expect(sm.get('collapsedGroups')).toEqual({ g2: false });
    });

    test('dot-path update still merges a single table', () => {
        sm.setState({ tablePositions: { a: { x: 1, y: 1 }, b: { x: 2, y: 2 } } });
        sm.setState('tablePositions.a', { x: 9, y: 9 });

        expect(sm.get('tablePositions')).toEqual({ a: { x: 9, y: 9 }, b: { x: 2, y: 2 } });
    });

    test('other nested state such as settings still deep-merges', () => {
        const before = sm.get('settings');
        sm.setState({ settings: { theme: 'dark' } });

        expect(sm.get('settings')).toEqual({ ...before, theme: 'dark' });
    });
});

describe('StateManager display preferences', () => {
    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
    });

    afterEach(() => {
        jest.useRealTimers();
    });

    test('are saved apart from the settings in effect', () => {
        const sm = new StateManager();
        sm.setState({ settings: { columnDisplayMode: 'key-ref-only' } });
        sm.saveState();

        const reloaded = new StateManager();
        expect(reloaded.state.settings.columnDisplayMode).toBe('key-ref-only');
        expect(reloaded.state.displayPrefs.columnDisplayMode).toBe('all');
    });

    test('start from the saved settings when none were stored yet', () => {
        localStorage.setItem(
            'er-diagram-settings',
            JSON.stringify({ settings: { maxVisibleColumns: 7 } })
        );
        expect(new StateManager().state.displayPrefs).toEqual({
            isDetailedView: true,
            columnDisplayMode: 'all',
            maxVisibleColumns: 7,
        });
    });
});
