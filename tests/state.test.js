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

describe('StateManager diagram library', () => {
    const SETTINGS = 'er-diagram-settings';
    let sm;
    const names = manager =>
        manager
            .listDiagrams()
            .map(d => d.name)
            .sort();
    const load = (manager, name, yamlData) => {
        expect(manager.startDiagram(name)).toBe(true);
        manager.setState({ yamlData, tablePositions: { t: { x: 1, y: 2 } } });
        manager.saveState();
        return manager.currentDiagramId;
    };

    beforeEach(() => {
        jest.useFakeTimers();
        localStorage.clear();
        sm = new StateManager();
    });

    afterEach(() => {
        jest.restoreAllMocks();
        jest.useRealTimers();
    });

    test('starting a diagram keeps the open one, unsaved edits included', () => {
        const a = load(sm, 'A', 'a: 1');
        sm.setState({ yamlData: 'a: 2' });
        load(sm, 'B', 'b: 1');

        expect(names(sm)).toEqual(['A', 'B']);
        expect(sm.openDiagram(a)).toBe(true);
        expect(sm.state.yamlData).toBe('a: 2');
        expect(sm.state.tablePositions).toEqual({ t: { x: 1, y: 2 } });
        expect(sm.getDiagramName()).toBe('A');
    });

    test('undo does not cross into another diagram', () => {
        const a = load(sm, 'A', 'a: 1');
        load(sm, 'B', 'b: 1');
        sm.openDiagram(a);
        expect(sm.canUndo()).toBe(false);
    });

    test('the open diagram is restored in a new session', () => {
        load(sm, 'A', 'a: 1');
        load(sm, 'B', 'b: 1');
        const next = new StateManager();
        expect(next.state.yamlData).toBe('b: 1');
        expect(next.getDiagramName()).toBe('B');
    });

    test('a diagram saved before the library becomes its first entry', () => {
        localStorage.setItem(
            SETTINGS,
            JSON.stringify({
                settings: { theme: 'ocean' },
                yamlData: 'old: 1',
                tablePositions: { t: { x: 5, y: 6 } },
                zoom: 0.5,
            })
        );
        const migrated = new StateManager();
        expect(names(migrated)).toEqual(['My diagram']);
        expect(migrated.state).toMatchObject({ yamlData: 'old: 1', zoom: 0.5 });
        expect(migrated.state.tablePositions).toEqual({ t: { x: 5, y: 6 } });
        expect(migrated.state.settings.theme).toBe('ocean');

        const again = new StateManager();
        expect(names(again)).toEqual(['My diagram']);
        expect(again.state.yamlData).toBe('old: 1');
    });

    test('a failed migration keeps the only copy', () => {
        const old = JSON.stringify({ settings: {}, yamlData: 'old: 1' });
        localStorage.setItem(SETTINGS, old);
        jest.spyOn(console, 'error').mockImplementation(() => {});
        const spy = jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        expect(new StateManager().state.yamlData).toBe('old: 1');
        spy.mockRestore();
        expect(localStorage.getItem(SETTINGS)).toBe(old);
    });

    test('nothing changes when the open diagram cannot be saved', () => {
        const a = load(sm, 'A', 'a: 1');
        jest.spyOn(console, 'error').mockImplementation(() => {});
        jest.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
            throw new Error('QuotaExceededError');
        });
        expect(sm.startDiagram('B')).toBe(false);
        expect(sm.currentDiagramId).toBe(a);
        expect(sm.state.yamlData).toBe('a: 1');
    });

    test('names are kept unique; rename and duplicate work', () => {
        const a = load(sm, 'A', 'a: 1');
        load(sm, 'A', 'b: 1');
        expect(names(sm)).toEqual(['A', 'A 2']);
        sm.renameDiagram(a, 'First');
        expect(sm.duplicateDiagram(a)).toBe(true);
        expect(names(sm)).toEqual(['A 2', 'First', 'First copy']);
    });

    test('deleting the open diagram empties the state and saving does not bring it back', () => {
        const a = load(sm, 'A', 'a: 1');
        sm.deleteDiagram(a);
        sm.saveState();
        expect(sm.state.yamlData).toBeNull();
        expect(sm.listDiagrams()).toEqual([]);
        expect(Object.keys(localStorage).filter(k => k.includes(a))).toEqual([]);
    });

    test('panning does not count as an edit', () => {
        load(sm, 'A', 'a: 1');
        const before = sm.listDiagrams()[0].updated;
        jest.advanceTimersByTime(5000);
        sm.setState({ pan: { x: 9, y: 9 } });
        sm.saveState();
        expect(sm.listDiagrams()[0].updated).toBe(before);
    });
});
