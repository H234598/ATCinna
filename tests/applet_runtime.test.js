#!/usr/bin/env node

"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");

const APPLET_PATH = path.join(__dirname, "..", "atcinna@H234598", "applet.js");

let constructors = 0;
let nextSignalId = 1;
const pendingProcesses = [];
const removedSources = [];

class Actor {
    constructor() {
        this.visible = true;
        this.reactive = true;
    }

    show() { this.visible = true; }
    hide() { this.visible = false; }
    add_style_class_name() {}
    remove_style_class_name() {}
}

class Menu {
    constructor() {
        this.items = [];
        this.handlers = new Map();
        this.isOpen = false;
    }

    addMenuItem(item) { this.items.push(item); }
    removeAll() { this.items = []; }
    connect(signal, callback) {
        const id = nextSignalId++;
        this.handlers.set(id, { signal, callback });
        return id;
    }
    emitOpen(isOpen) {
        this.isOpen = isOpen;
        for (const handler of this.handlers.values()) {
            if (handler.signal === "open-state-changed") {
                handler.callback(this, isOpen);
            }
        }
    }
    destroy() { this.destroyed = true; }
}

class PopupMenuItem {
    constructor(label) {
        constructors += 1;
        this.label = { text: label };
        this.actor = new Actor();
        this.handlers = new Map();
        this.sensitive = true;
    }

    connect(signal, callback) {
        const id = nextSignalId++;
        this.handlers.set(id, { signal, callback });
        return id;
    }
    activate() {
        for (const handler of this.handlers.values()) {
            if (handler.signal === "activate") {
                handler.callback(this);
            }
        }
    }
    setSensitive(value) { this.sensitive = Boolean(value); }
}

class PopupSubMenuMenuItem extends PopupMenuItem {
    constructor(label) {
        super(label);
        this.menu = new Menu();
    }
}

class PopupMenuSection extends Menu {
    constructor() {
        super();
        this.actor = new Actor();
    }
}

class FakeProcess {
    constructor(argv) {
        this.argv = argv;
        this.callback = null;
        this.forceExitCount = 0;
        pendingProcesses.push(this);
    }

    communicate_utf8_async(_stdin, _cancellable, callback) { this.callback = callback; }
    communicate_utf8_finish(result) { return [true, result.stdout, result.stderr]; }
    get_exit_status() { return this.status; }
    force_exit() { this.forceExitCount += 1; }
    complete(status, stdout, stderr = "") {
        this.status = status;
        this.callback(this, { stdout, stderr });
    }
}

const context = {
    console,
    global: { userdatadir: "/tmp" },
    imports: {
        gi: {
            Gio: {
                Subprocess: { newv: (argv) => new FakeProcess(argv) },
                SubprocessFlags: { STDOUT_PIPE: 1, STDERR_PIPE: 2, STDIN_PIPE: 4 },
                DBusExportedObject: { wrapJSObject: () => ({}) },
                DBus: { session: {} },
                BusNameOwnerFlags: { REPLACE: 1 },
            },
            GLib: {
                SOURCE_REMOVE: false,
                source_remove: (id) => { removedSources.push(id); },
                build_filenamev: (parts) => parts.join("/"),
                get_user_cache_dir: () => "/tmp/cache",
                get_user_data_dir: () => "/tmp/data",
                get_user_config_dir: () => "/tmp/config",
                FileTest: { EXISTS: 1, IS_EXECUTABLE: 2 },
                file_test: () => true,
            },
            St: {},
        },
        mainloop: {},
        ui: {
            applet: {
                TextIconApplet: class {},
                AllowedLayout: { BOTH: 3 },
            },
            main: {},
            popupMenu: { PopupMenuItem, PopupSubMenuMenuItem, PopupMenuSection },
            settings: {},
        },
        misc: { util: {} },
    },
};

vm.createContext(context);
const source = fs.readFileSync(APPLET_PATH, "utf8") + "\nglobalThis.ATCinnaAppletForTest = ATCinnaApplet;";
vm.runInContext(source, context, { filename: APPLET_PATH });
const ATCinnaApplet = context.ATCinnaAppletForTest;

function makeRendererApplet() {
    const applet = Object.create(ATCinnaApplet.prototype);
    applet._removed = false;
    applet._resultsSection = new PopupMenuSection();
    applet._historySection = new PopupMenuSection();
    applet._favoritesSection = new PopupMenuSection();
    applet._resultSelectionItems = new Set();
    applet._resultItemsCache = [];
    applet._resultRows = [];
    applet._resultActionsInitialized = false;
    applet._queueListSection = new PopupMenuSection();
    applet._queueSelectionItems = new Set();
    applet._queueItemsCache = [];
    applet._queueRows = [];
    applet._queueEmptyItem = null;
    applet._filterProfilesListSection = new PopupMenuSection();
    applet._filterProfileRows = [];
    applet._filterProfileStatusItem = null;
    applet._historyRows = [];
    applet._historyHeadingItem = null;
    applet._historyEmptyItem = null;
    applet._bookmarkRows = [];
    applet._bookmarkHeadingItem = null;
    applet._bookmarkEmptyItem = null;
    applet._bookmarkClearItem = null;
    applet._infoSection = new PopupMenuSection();
    applet._infoRows = new Map();
    applet._infoHeaderItem = null;
    applet._infoEmptyItem = null;
    applet._downloadErrorSection = new PopupMenuSection();
    applet._downloadErrorRows = [];
    applet._downloadErrorHeadingItem = null;
    applet._downloadErrorEmptyItem = null;
    applet._downloadErrorClearItem = null;
    applet._downloadErrorDisableItem = null;
    applet.downloadDialogErrorShow = true;
    applet._clearHistoryAndFavorites = () => {};
    applet._setStatus = () => {};
    applet._playItem = (item) => { applet.played = item; };
    return applet;
}

function testInfoAndErrorPools() {
    constructors = 0;
    const applet = makeRendererApplet();
    const fields = [
        ["Titel", "A title"],
        ["Sender", "A sender"],
        { label: "URL", value: "https://example.test/audio", clickable: true, action: () => {} },
    ];
    applet._renderInfoSection(fields);
    applet._renderDownloadErrors([{ title: "broken", error: "failure", url: "https://example.test/broken" }]);
    assert.equal(applet._downloadErrorRows[0].menu.items.length, 0, "download-error details stay lazy");
    const afterFirst = constructors;
    for (let index = 0; index < 1000; index += 1) {
        applet._renderInfoSection([
            ["Titel", `title-${index}`],
            ["Sender", `sender-${index}`],
            { label: "URL", value: `https://example.test/${index}`, clickable: true, action: () => {} },
        ]);
        applet._renderDownloadErrors([{ title: `broken-${index}`, error: `failure-${index}` }]);
    }
    assert.equal(constructors, afterFirst, "info and download-error pools do not grow across refreshes");
}

function testBoundedSecondaryPools() {
    constructors = 0;
    const applet = makeRendererApplet();
    applet._applyFilterProfile = (profile) => { applet.appliedProfile = profile; };
    const profiles = Array.from({ length: 20 }, (_unused, index) => ({ name: `profile-${index}` }));
    applet._renderFilterProfiles(profiles);
    const profileConstructors = constructors;
    for (let index = 0; index < 1000; index += 1) {
        applet._renderFilterProfiles(profiles.map((profile) => ({ name: `${profile.name}-${index}` })));
    }
    assert.equal(constructors, profileConstructors, "filter-profile rows are reused");
    applet._filterProfileRows[0].activate();
    assert.equal(applet.appliedProfile.name, "profile-0-999", "profile action uses current row data");

    const entries = makeResults("secondary", 5);
    applet._renderHistory(entries);
    applet._renderBookmarks(entries);
    assert.equal(applet._historyRows[0].menu.items.length, 0, "history actions stay lazy");
    assert.equal(applet._bookmarkRows[0].menu.items.length, 0, "bookmark actions stay lazy");
    const secondaryConstructors = constructors;
    for (let index = 0; index < 1000; index += 1) {
        const current = makeResults(`secondary-${index}`, 5);
        applet._renderHistory(current);
        applet._renderBookmarks(current);
    }
    assert.equal(constructors, secondaryConstructors, "history and bookmark parent rows are reused");
}

function testPersistentLazyQueuePool() {
    constructors = 0;
    const applet = makeRendererApplet();
    const queueResults = makeResults("queue", 20).map((item) => ({ ...item, status: "queued" }));
    applet._renderQueue(queueResults);

    assert.equal(applet._queueRows.length, 20, "queue uses one persistent parent row per visible entry");
    assert.equal(applet._queueRows[0].menu.items.length, 0, "closed queue rows stay lightweight");
    assert.ok(constructors <= 21, `closed queue render must stay lightweight, got ${constructors} objects`);

    const afterFirst = constructors;
    for (let index = 0; index < 1000; index += 1) {
        const entries = makeResults(`queue-${index}`, 20).map((item) => ({ ...item, status: "queued" }));
        applet._renderQueue(entries);
    }
    assert.equal(constructors, afterFirst, "queue refreshes reuse the parent-row pool");

    const current = makeResults("queue-current", 20).map((item) => ({ ...item, status: "queued" }));
    applet._renderQueue(current);
    const row = applet._queueRows[0];
    row.menu.emitOpen(true);
    const beforeToggle = constructors;
    let listReloads = 0;
    applet._runQueueList = () => { listReloads += 1; };
    const toggle = row.menu.items.find((item) => item.label.text === "Auswahl umschalten");
    assert.ok(toggle, "hydrated queue row exposes selection toggle");
    toggle.activate();
    assert.equal(listReloads, 0, "selection toggle updates the existing pool without another helper request");
    assert.equal(constructors, beforeToggle, "selection toggle does not rebuild queue actions");
    assert.ok(applet._queueSelectionItems.has(`url:${current[0].url}`), "selection targets current queue row data");
}

function makeResults(prefix, count) {
    return Array.from({ length: count }, (_unused, index) => ({
        url: `https://example.test/${prefix}/${index}`,
        website: `https://example.test/site/${prefix}/${index}`,
        title: `${prefix} title ${index}`,
        sender: `${prefix} sender`,
        genre: "genre",
        topic: "topic",
    }));
}

function testPersistentLazyResultPool() {
    constructors = 0;
    const applet = makeRendererApplet();
    const first = makeResults("first", 100);
    applet._renderResults(first, false);

    assert.equal(applet._resultRows.length, 100, "one lightweight parent row per visible result");
    assert.equal(applet._resultRows[0].menu.items.length, 0, "deep result actions stay lazy while closed");
    assert.ok(constructors <= 125, `initial closed render must stay lightweight, got ${constructors} objects`);

    const afterFirst = constructors;
    for (let index = 0; index < 1000; index += 1) {
        applet._renderResults(makeResults(`render-${index}`, 100), false);
    }
    assert.equal(constructors, afterFirst, "repeated result renders reuse batch actions and parent rows");

    const row = applet._resultRows[0];
    row.menu.emitOpen(true);
    assert.ok(row.menu.items.length > 0, "opening one result hydrates only that result's actions");
    assert.equal(applet._resultRows[1].menu.items.length, 0, "neighboring result remains unhydrated");

    row.menu.emitOpen(false);
    const current = makeResults("current", 100);
    applet._renderResults(current, false);
    row.menu.emitOpen(true);
    const play = row.menu.items.find((item) => item.label.text === "Abspielen");
    assert.ok(play, "hydrated row exposes play action");
    play.activate();
    assert.equal(applet.played.url, current[0].url, "reused row actions target current row data");
}

function testHelperGenerationsAndTeardown() {
    pendingProcesses.length = 0;
    removedSources.length = 0;
    const applet = Object.create(ATCinnaApplet.prototype);
    applet._removed = false;
    applet._helperPath = "/helper";
    applet._helperProcesses = new Set();
    applet._channelProcesses = new Map();
    applet._channelGenerations = new Map();

    const delivered = [];
    applet._runHelper(["search", "--query=old"], () => delivered.push("old"), { channel: "search", replace: true });
    applet._runHelper(["search", "--query=new"], () => delivered.push("new"), { channel: "search", replace: true });
    assert.equal(pendingProcesses[0].forceExitCount, 1, "new search cancels the prior search process");
    pendingProcesses[1].complete(0, "{}");
    pendingProcesses[0].complete(0, "{}");
    assert.deepEqual(delivered, ["new"], "stale search completion is ignored");

    applet._queueEditDialogPath = "/queue-dialog";
    applet.downloadFileNameTemplate = "";
    applet._setStatus = () => {};
    applet._runQueueEditDialog({ url: "https://example.test/dialog", title: "dialog" });
    const dialogProcess = pendingProcesses[2];
    assert.ok(applet._helperProcesses.has(dialogProcess), "dialog subprocess is tracked as an owned resource");

    const activeA = new FakeProcess(["a"]);
    const activeB = new FakeProcess(["b"]);
    applet._helperProcesses.add(activeA);
    applet._helperProcesses.add(activeB);
    applet._refreshTimer = 11;
    applet._searchDebounceTimer = 12;
    applet._dbusImpl = null;
    applet._dbusOwnerId = 0;
    applet.settings = { finalizeCount: 0, finalize() { this.finalizeCount += 1; } };
    const settings = applet.settings;
    applet.menu = new Menu();
    applet.menuManager = { removed: 0, removeMenu() { this.removed += 1; } };
    const manager = applet.menuManager;

    applet.on_applet_removed_from_panel();
    applet.on_applet_removed_from_panel();
    assert.equal(activeA.forceExitCount, 1, "teardown stops each helper exactly once");
    assert.equal(activeB.forceExitCount, 1, "teardown stops every helper");
    assert.equal(dialogProcess.forceExitCount, 1, "teardown stops the queue dialog helper");
    assert.deepEqual(removedSources, [11, 12], "teardown removes both timers exactly once");
    assert.equal(settings.finalizeCount, 1, "settings finalize is idempotent");
    assert.equal(manager.removed, 1, "menu manager releases the applet menu");
    assert.equal(applet.menu, null, "menu reference is released");
}

testPersistentLazyResultPool();
testPersistentLazyQueuePool();
testBoundedSecondaryPools();
testInfoAndErrorPools();
testHelperGenerationsAndTeardown();
console.log("ATCinna runtime stability tests passed");
