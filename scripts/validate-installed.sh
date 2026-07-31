#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
TARGET_DIR_DEFAULT="${HOME}/.local/share/cinnamon/applets"
APPLET_ID="atcinna@H234598"
VERSION_FILE="$REPO_ROOT/VERSION"
TARGET_DIR="$TARGET_DIR_DEFAULT"
VERSION=""

usage() {
    cat <<'EOF'
Usage:
  ./scripts/validate-installed.sh [--target-dir DIR] [--version VERSION]
EOF
}

while [[ $# -gt 0 ]]; do
    case "$1" in
        --target-dir)
            if [[ $# -lt 2 ]]; then
                echo "ERROR: --target-dir requires a directory argument"
                usage
                exit 1
            fi
            TARGET_DIR="$2"
            shift 2
            ;;
        --version)
            if [[ $# -lt 2 ]]; then
                echo "ERROR: --version requires a version argument"
                usage
                exit 1
            fi
            VERSION="$2"
            shift 2
            ;;
        -h|--help)
            usage
            exit 0
            ;;
        *)
            echo "ERROR: unknown option: $1"
            usage
            exit 1
            ;;
    esac
done

if [[ ! -d "$TARGET_DIR" ]]; then
    echo "ERROR: target-dir does not exist: $TARGET_DIR"
    exit 1
fi

if [[ -z "$VERSION" ]]; then
    if [[ -f "$VERSION_FILE" ]]; then
        VERSION="$(tr -d '[:space:]' < "$VERSION_FILE")"
    fi
fi
if [[ -z "$VERSION" ]]; then
    echo "ERROR: version not provided and VERSION file is missing or empty"
    exit 1
fi

APPLET_DIR="$TARGET_DIR/$APPLET_ID"
HELPER="$APPLET_DIR/scripts/atcinna-catalog"
SEARCH_DIALOG="$APPLET_DIR/scripts/atcinna-search-dialog"
QUEUE_EDIT_DIALOG="$APPLET_DIR/scripts/atcinna-queue-edit-dialog"
BLACKLIST_DIALOG="$APPLET_DIR/scripts/atcinna-blacklist-dialog"
FILTER_PROFILES_DIALOG="$APPLET_DIR/scripts/atcinna-filter-profiles-dialog"
APPLET_JS="$APPLET_DIR/applet.js"
SETTINGS_SCHEMA="$APPLET_DIR/settings-schema.json"
METADATA_JSON="$APPLET_DIR/metadata.json"
TMP_DIR="$(mktemp -d)"
export PYTHONPYCACHEPREFIX="$TMP_DIR/pycache"

cleanup() {
    rm -rf "$TMP_DIR"
}
trap cleanup EXIT

require_command() {
    local cmd="$1"
    if ! command -v "$cmd" >/dev/null 2>&1; then
        echo "ERROR: required command missing: $cmd"
        return 1
    fi
}

require_command jq
require_command node
require_command xz
require_command python3

if [[ ! -d "$APPLET_DIR" ]]; then
    echo "ERROR: installed applet directory missing: $APPLET_DIR"
    exit 1
fi

for required_file in \
    "$APPLET_JS" \
    "$SETTINGS_SCHEMA" \
    "$APPLET_DIR/stylesheet.css" \
    "$METADATA_JSON" \
    "$HELPER" \
    "$SEARCH_DIALOG" \
    "$BLACKLIST_DIALOG" \
    "$FILTER_PROFILES_DIALOG"; do
    if [[ ! -f "$required_file" ]]; then
        echo "ERROR: expected installed file missing: $required_file"
        exit 1
    fi
done

if [[ ! -x "$HELPER" ]]; then
    echo "ERROR: helper not executable: $HELPER"
    exit 1
fi
if [[ ! -x "$SEARCH_DIALOG" ]]; then
    echo "ERROR: search dialog not executable: $SEARCH_DIALOG"
    exit 1
fi
if [[ ! -x "$QUEUE_EDIT_DIALOG" ]]; then
    echo "ERROR: queue edit dialog not executable: $QUEUE_EDIT_DIALOG"
    exit 1
fi
if [[ ! -x "$BLACKLIST_DIALOG" ]]; then
    echo "ERROR: blacklist dialog not executable: $BLACKLIST_DIALOG"
    exit 1
fi
if [[ ! -x "$FILTER_PROFILES_DIALOG" ]]; then
    echo "ERROR: filter profiles dialog not executable: $FILTER_PROFILES_DIALOG"
    exit 1
fi

jq -e . "$METADATA_JSON" >/dev/null
jq -e . "$SETTINGS_SCHEMA" >/dev/null

if ! uuid="$(jq -r '.uuid // empty' "$METADATA_JSON")"; then
    echo "ERROR: metadata uuid is not readable"
    exit 1
fi
if [[ "$uuid" != "$APPLET_ID" ]]; then
    echo "ERROR: metadata uuid mismatch: expected '$APPLET_ID', got '${uuid}'"
    exit 1
fi

meta_version="$(jq -r '.version // empty' "$METADATA_JSON")"
if [[ -z "$meta_version" ]]; then
    echo "ERROR: metadata version missing"
    exit 1
fi
if [[ "$meta_version" != "$VERSION" ]]; then
    echo "ERROR: metadata version mismatch: expected '$VERSION', got '$meta_version'"
    exit 1
fi

for key in "title-filter" "theme-title-filter" "somewhere-filter" "max-days-filter" "min-duration-filter" "max-duration-filter" "only-new-filter" "only-bookmarks-filter" "hide-history-filter" "podcast-filter" "system-dark-theme" "system-color-theme-1" "show-filter-section" "show-info-section" "download-file-name-template" "download-info-file" "download-show-notification" "download-dialog-error-show"; do
    if ! jq -e --arg key "$key" 'has($key)' "$SETTINGS_SCHEMA" >/dev/null; then
        echo "ERROR: settings-schema key missing: $key"
        exit 1
    fi
done
if ! rg -q -F 'this.settings.bind("download-dialog-error-show", "downloadDialogErrorShow", null);' "$APPLET_JS"; then
    echo "ERROR: installed applet does not bind download-dialog-error-show"
    exit 1
fi
if ! rg -q -F 'this.settings.bind("download-file-name-template", "downloadFileNameTemplate", null);' "$APPLET_JS"; then
    echo "ERROR: installed applet does not bind download-file-name-template"
    exit 1
fi
if ! rg -q -F 'this.settings.bind("system-dark-theme", "systemDarkTheme", this._onDarkThemeChanged.bind(this));' "$APPLET_JS"; then
    echo "ERROR: installed applet does not bind system-dark-theme"
    exit 1
fi
if ! rg -q -F 'this.settings.bind("system-color-theme-1", "systemColorTheme1", this._onColorThemeChanged.bind(this));' "$APPLET_JS"; then
    echo "ERROR: installed applet does not bind system-color-theme-1"
    exit 1
fi
if ! rg -q -F '"download-file-name-template": "%t-%T-%Z.mp4"' "$APPLET_JS"; then
    echo "ERROR: installed applet reset defaults do not restore download-file-name-template"
    exit 1
fi
if ! rg -q -F '"system-dark-theme": false' "$APPLET_JS"; then
    echo "ERROR: installed applet reset defaults do not restore system-dark-theme"
    exit 1
fi
if ! rg -q -F '"system-color-theme-1": false' "$APPLET_JS"; then
    echo "ERROR: installed applet reset defaults do not restore system-color-theme-1"
    exit 1
fi
if ! rg -q -F 'this.settings.setValue("system-dark-theme", defaults["system-dark-theme"]);' "$APPLET_JS"; then
    echo "ERROR: installed applet reset does not persist system-dark-theme"
    exit 1
fi
if ! rg -q -F 'this.settings.setValue("system-color-theme-1", defaults["system-color-theme-1"]);' "$APPLET_JS"; then
    echo "ERROR: installed applet reset does not persist system-color-theme-1"
    exit 1
fi
if ! rg -q -F 'this.settings.setValue("download-file-name-template", defaults["download-file-name-template"]);' "$APPLET_JS"; then
    echo "ERROR: installed applet reset does not persist download-file-name-template"
    exit 1
fi
if ! rg -q -F '"download-dialog-error-show": true' "$APPLET_JS"; then
    echo "ERROR: installed applet reset defaults do not enable download-dialog-error-show"
    exit 1
fi
if ! rg -q -F 'this.settings.setValue("download-dialog-error-show", defaults["download-dialog-error-show"]);' "$APPLET_JS"; then
    echo "ERROR: installed applet reset does not persist download-dialog-error-show"
    exit 1
fi
if ! rg -q -F 'new PopupMenu.PopupSwitchMenuItem("Dunkle Oberfläche"' "$APPLET_JS"; then
    echo "ERROR: installed applet does not contain dark surface switch"
    exit 1
fi
if ! rg -q -F 'new PopupMenu.PopupSwitchMenuItem("Farb-Modus-1"' "$APPLET_JS"; then
    echo "ERROR: installed applet does not contain Farb-Modus-1 switch"
    exit 1
fi
if ! rg -q -F '_onDarkThemeChanged' "$APPLET_JS"; then
    echo "ERROR: installed applet is missing _onDarkThemeChanged handler"
    exit 1
fi
if ! rg -q -F 'const nextValue = this._boolSetting(state, false)' "$APPLET_JS"; then
    echo "ERROR: installed applet dark surface switch does not use toggled state"
    exit 1
fi
if ! rg -q -F '_applyDarkTheme()' "$APPLET_JS"; then
    echo "ERROR: installed applet is missing _applyDarkTheme handler"
    exit 1
fi
if ! rg -q -F 'add_style_class_name("atcinna-dark-surface")' "$APPLET_JS"; then
    echo "ERROR: installed applet does not apply atcinna-dark-surface class"
    exit 1
fi
if ! rg -q -F 'remove_style_class_name("atcinna-dark-surface")' "$APPLET_JS"; then
    echo "ERROR: installed applet does not clear atcinna-dark-surface class"
    exit 1
fi
if ! rg -q -F '_onColorThemeChanged' "$APPLET_JS"; then
    echo "ERROR: installed applet is missing _onColorThemeChanged handler"
    exit 1
fi
if ! rg -q -F '_applyColorTheme()' "$APPLET_JS"; then
    echo "ERROR: installed applet is missing _applyColorTheme handler"
    exit 1
fi
if ! rg -q -F 'const nextValue = this._boolSetting(state, false)' "$APPLET_JS"; then
    echo "ERROR: installed applet switch handlers do not use toggled state"
    exit 1
fi
if ! rg -q -F 'add_style_class_name("atcinna-color-mode-1")' "$APPLET_JS"; then
    echo "ERROR: installed applet does not apply atcinna-color-mode-1 class"
    exit 1
fi
if ! rg -q -F 'remove_style_class_name("atcinna-color-mode-1")' "$APPLET_JS"; then
    echo "ERROR: installed applet does not clear atcinna-color-mode-1 class"
    exit 1
fi
if ! rg -q -F '.atcinna-dark-surface' "$APPLET_DIR/stylesheet.css"; then
    echo "ERROR: installed stylesheet is missing atcinna-dark-surface class"
    exit 1
fi
if ! rg -q -F '.atcinna-color-mode-1' "$APPLET_DIR/stylesheet.css"; then
    echo "ERROR: installed stylesheet is missing atcinna-color-mode-1 class"
    exit 1
fi
if ! rg -q -F '_runDownloadErrorList(false)' "$APPLET_JS"; then
    echo "ERROR: installed automatic download error display should not overwrite the active download status"
    exit 1
fi

node --check "$APPLET_JS" >/dev/null
python3 - "$APPLET_JS" <<'PY'
import re
import sys
from pathlib import Path

source_path = Path(sys.argv[1])
source = source_path.read_text(encoding="utf-8")

checks = {
    "on_applet_clicked handles left click": re.compile(
        r"on_applet_clicked\s*\(\s*event\s*\)\s*\{[\s\S]*?\btypeof\s+event\.get_button\s*===\s*['\"]function['\"][\s\S]*?\bevent\.get_button\s*\(\s*\)\s*!==\s*1[\s\S]*?\bthis\.menu\.open\s*\(\s*true\s*\)\s*;",
        re.S,
    ),
    "Einstellungen menu item is created": re.compile(
        r"this\._openSettingsItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Einstellungen['\"]\s*\)",
        re.S,
    ),
    "Einstellungen item calls settings handler": re.compile(
        r"this\._openSettingsItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{[^{}]*\bthis\._openAppletSettings\s*\(\s*\)\s*;",
        re.S,
    ),
    "Einstellungen item is added to menu": re.compile(
        r"this\.menu\.addMenuItem\s*\(\s*this\._openSettingsItem\s*\)",
        re.S,
    ),
    "settings handler calls configureApplet": re.compile(
        r"_openAppletSettings\s*\(\s*\)\s*\{[\s\S]*?\bthis\.configureApplet\s*\(\s*\)\s*;",
        re.S,
    ),
    "Bookmarks submenu is created": re.compile(
        r"this\._bookmarksMenu\s*=\s*new\s+PopupMenu\.PopupSubMenuMenuItem\s*\(\s*['\"]Bookmarks['\"]\s*\)",
        re.S,
    ),
    "Bookmarks add action is wired": re.compile(
        r"this\._bookmarksAddSelectedItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Neue Bookmarks anlegen['\"]\s*\)[\s\S]*?this\._bookmarksAddSelectedItem\.connect\s*\(\s*['\"]activate['\"][\s\S]*?this\._runResultBookmarkSelected\s*\(\s*\)",
        re.S,
    ),
    "Bookmarks remove action is wired": re.compile(
        r"this\._bookmarksRemoveSelectedItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Bookmarks löschen['\"]\s*\)[\s\S]*?this\._bookmarksRemoveSelectedItem\.connect\s*\(\s*['\"]activate['\"][\s\S]*?this\._runResultRemoveBookmarksSelected\s*\(\s*\)",
        re.S,
    ),
    "Bookmarks clear action is wired": re.compile(
        r"this\._bookmarksClearItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Alle angelegten Bookmarks löschen['\"]\s*\)[\s\S]*?this\._bookmarksClearItem\.connect\s*\(\s*['\"]activate['\"][\s\S]*?this\._runBookmarkClear\s*\(\s*\)",
        re.S,
    ),
    "Bookmarks submenu is added to the main menu": re.compile(
        r"this\.menu\.addMenuItem\s*\(\s*this\._bookmarksMenu\s*\)",
        re.S,
    ),
    "Bookmarks add action starts disabled": re.compile(
        r"this\._bookmarksAddSelectedItem\.setSensitive\s*\(\s*false\s*\)",
        re.S,
    ),
    "Bookmarks remove action starts disabled": re.compile(
        r"this\._bookmarksRemoveSelectedItem\.setSensitive\s*\(\s*false\s*\)",
        re.S,
    ),
    "Bookmarks add action follows result selection sensitivity": re.compile(
        r"if\s*\(\s*this\._bookmarksAddSelectedItem\s*\)\s*\{[\s\S]*?this\._bookmarksAddSelectedItem\.setSensitive\s*\(\s*hasSelection\s*\)",
        re.S,
    ),
    "Bookmarks remove action follows result selection sensitivity": re.compile(
        r"if\s*\(\s*this\._bookmarksRemoveSelectedItem\s*\)\s*\{[\s\S]*?this\._bookmarksRemoveSelectedItem\.setSensitive\s*\(\s*hasSelection\s*\)",
        re.S,
    ),
    "Hilfe submenu has web entry": re.compile(
        r"this\._helpWebItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Anleitung im Web['\"]\s*\)",
        re.S,
    ),
    "web help handler is wired": re.compile(
        r"this\._helpWebItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._openWebHelp\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile save label is updated": re.compile(
        r"this\._saveFilterProfileItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Filtereinstellungen in neuem Filterprofil speichern['\"]\s*\)",
        re.S,
    ),
    "filter profile reload label is created": re.compile(
        r"this\._reloadFilterProfileItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Aktuelles Filterprofil wieder laden['\"]\s*\)",
        re.S,
    ),
    "filter profile active save label is created": re.compile(
        r"this\._saveActiveFilterProfileItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Filtereinstellungen in aktuellem Filterprofil speichern['\"]\s*\)",
        re.S,
    ),
    "filter profile current remove label is created": re.compile(
        r"this\._removeCurrentFilterProfileItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Aktuelles Filterprofil löschen['\"]\s*\)",
        re.S,
    ),
    "filter profile rename label is created": re.compile(
        r"this\._renameCurrentFilterProfileItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Aktuelles Filterprofil umbenennen['\"]\s*\)",
        re.S,
    ),
    "filter profile manage label is updated": re.compile(
        r"this\._manageFilterProfilesItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Filterprofile in eigenem Fenster anzeigen['\"]\s*\)",
        re.S,
    ),
    "filter profile sort label is created": re.compile(
        r"this\._sortFilterProfilesItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Filterprofile sortieren['\"]\s*\)",
        re.S,
    ),
    "filter profile reset label is created": re.compile(
        r"this\._resetFilterProfilesItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Alle Filterprofile wieder herstellen['\"]\s*\)",
        re.S,
    ),
    "filter profile clear label is created": re.compile(
        r"this\._clearFilterProfilesItem\s*=\s*new\s+PopupMenu\.PopupMenuItem\s*\(\s*['\"]Alle Filterprofile löschen['\"]\s*\)",
        re.S,
    ),
    "filter profile sort handler is wired": re.compile(
        r"this\._sortFilterProfilesItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._sortFilterProfiles\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile reset handler is wired": re.compile(
        r"this\._resetFilterProfilesItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._resetFilterProfiles\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile clear handler is wired": re.compile(
        r"this\._clearFilterProfilesItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._clearFilterProfiles\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile reload handler is wired": re.compile(
        r"this\._reloadFilterProfileItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._reloadCurrentFilterProfile\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile active save handler is wired": re.compile(
        r"this\._saveActiveFilterProfileItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._saveActiveFilterProfile\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile current remove handler is wired": re.compile(
        r"this\._removeCurrentFilterProfileItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._removeCurrentFilterProfile\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
    "filter profile rename handler is wired": re.compile(
        r"this\._renameCurrentFilterProfileItem\.connect\s*\(\s*['\"]activate['\"]\s*,\s*\(\s*\)\s*=>\s*\{\s*this\._renameCurrentFilterProfile\s*\(\s*\)\s*;\s*\}\)",
        re.S,
    ),
}

missing = [description for description, pattern in checks.items() if not pattern.search(source)]
if missing:
    for description in missing:
        print(f"ERROR: installed applet contract violation in {source_path}: {description}")
    raise SystemExit(1)
PY

if ! rg -q -F 'label: "URL"' "$APPLET_JS"; then
    echo "ERROR: installed applet info metadata is missing URL clickable row"
    exit 1
fi
if ! rg -q -F 'label: "Website"' "$APPLET_JS"; then
    echo "ERROR: installed applet info metadata is missing Website clickable row"
    exit 1
fi
if ! rg -q -F 'clickable: true' "$APPLET_JS"; then
    echo "ERROR: installed applet info metadata is missing clickable marker"
    exit 1
fi
if ! rg -q -F 'action: (value) => this._xdgOpen(value)' "$APPLET_JS"; then
    echo "ERROR: installed applet info metadata action is not wired to _xdgOpen"
    exit 1
fi
for info_date_contract in \
    '["Datum", safeItem.date]' \
    '["Zeit", safeItem.time]' \
    '["Dauer [min]", safeItem.duration]' \
    '["Größe [MB]", safeItem.size]'; do
    if ! rg -q -F "${info_date_contract}" "$APPLET_JS"; then
        echo "ERROR: installed applet info date/time/duration/size contract is missing: ${info_date_contract}"
        exit 1
    fi
done
if rg -q -F '["Dauer", safeItem.duration]' "$APPLET_JS"; then
    echo "ERROR: installed applet old info duration label is still present"
    exit 1
fi
if rg -q -F '["Datum/Uhrzeit/Dauer"' "$APPLET_JS"; then
    echo "ERROR: installed applet combined info date/time/duration row is still present"
    exit 1
fi
for helper_info_file_contract in \
    'Dauer [min]:' \
    'Größe [MB]:' \
    '_download_info_size_mb(destination)' \
    'Path(destination).stat().st_size'; do
    if ! rg -q -F "${helper_info_file_contract}" "$HELPER"; then
        echo "ERROR: installed helper download info file contract is missing: ${helper_info_file_contract}"
        exit 1
    fi
done
if rg -q -F 'f"Dauer:         ' "$HELPER"; then
    echo "ERROR: installed helper old download info duration label is still present"
    exit 1
fi
for about_path_contract in \
    'this._cacheDirPath = GLib.build_filenamev([GLib.get_user_cache_dir(), UUID]);' \
    'this._dataDirPath = GLib.build_filenamev([GLib.get_user_data_dir(), UUID]);' \
    'this._audioListPath = GLib.build_filenamev([this._cacheDirPath, "audios.xz"]);' \
    'this._catalogDbPath = GLib.build_filenamev([this._cacheDirPath, "catalog.sqlite"]);' \
    'this._settingsFilePath = GLib.build_filenamev([GLib.get_user_config_dir(), "cinnamon", "spices", UUID, UUID + ".json"]);' \
    '["Audioliste", this._audioListPath]' \
    '["Katalogdatenbank", this._catalogDbPath]' \
    '["Datenordner", this._dataDirPath]' \
    '["Einstellungen", this._settingsFilePath]'; do
    if ! rg -q -F "${about_path_contract}" "$APPLET_JS"; then
        echo "ERROR: installed applet about path contract is missing: ${about_path_contract}"
        exit 1
    fi
done
for info_state_contract in \
    '_yesNoInfoValue(value)' \
    'return value ? "Ja" : "Nein";' \
    'text === "ja"' \
    '["Neu", this._yesNoInfoValue(safeItem.is_new)]' \
    '["Podcast", this._yesNoInfoValue(safeItem.podcast)]'; do
    if ! rg -q -F "${info_state_contract}" "$APPLET_JS"; then
        echo "ERROR: installed applet info new/podcast status contract is missing: ${info_state_contract}"
        exit 1
    fi
done
for queue_info_contract in \
    '_hasQueueInfoFields(item)' \
    'Object.prototype.hasOwnProperty.call(safeItem, key)' \
    'this._hasQueueInfoFields(safeItem)' \
    '["Status", safeItem.status]' \
    '["Ordner", safeItem.folder]' \
    '["Dateiname", safeItem.download_file_name]' \
    '["Dateinamensvorlage", safeItem.download_file_name_template]' \
    '["Infodatei", this._yesNoInfoValue(safeItem.info_file)]' \
    '["Fehler", safeItem.error]' \
    '["Zurückgestellt", this._yesNoInfoValue(safeItem.placed_back)]'; do
    if ! rg -q -F "${queue_info_contract}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue info contract is missing: ${queue_info_contract}"
        exit 1
    fi
done
if ! rg -q -F 'const isTuple = Array.isArray(field);' "$APPLET_JS"; then
    echo "ERROR: installed applet info renderer does not support field metadata"
    exit 1
fi
if ! rg -q -F 'const itemLabel = `${label}: ${this._shortText(value)}`;' "$APPLET_JS"; then
    echo "ERROR: installed applet info section should use a shared label for non-clickable submenus"
    exit 1
fi
if ! rg -q -F 'itemRow = new PopupMenu.PopupSubMenuMenuItem("");' "$APPLET_JS"; then
    echo "ERROR: installed applet info section should render non-clickable rows as submenus"
    exit 1
fi
if ! rg -q -F 'const copyItem = new PopupMenu.PopupMenuItem("Kopieren");' "$APPLET_JS"; then
    echo "ERROR: installed applet info section should expose Kopieren menu item for non-clickable rows"
    exit 1
fi
if ! rg -q -F 'copyItem.connect("activate", () => {' "$APPLET_JS"; then
    echo "ERROR: installed applet info section Kopieren menu item must have activate handler"
    exit 1
fi
if ! rg -q -F 'this._copyToClipboard(current.value, "Kopieren");' "$APPLET_JS"; then
    echo "ERROR: installed applet info section Kopieren action must call _copyToClipboard"
    exit 1
fi

if ! rg -q -F "Audio-URL kopieren" "$APPLET_JS"; then
    echo "ERROR: installed applet label is missing: Audio-URL kopieren"
    exit 1
fi
if ! rg -q -F "Bookmarks anzeigen" "$APPLET_JS"; then
    echo "ERROR: installed applet label is missing: Bookmarks anzeigen"
    exit 1
fi
for applet_label in "Neue Bookmarks anlegen" "Bookmarks löschen" "Alle angelegten Bookmarks löschen"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet label is missing: ${applet_label}"
        exit 1
    fi
done
for applet_bookmark_ui_label in "nur Bookmarks" "Nur Bookmarks" "Bookmarks" "keine Bookmarks"; do
    if ! rg -q -F "${applet_bookmark_ui_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet bookmark UI wording is missing: ${applet_bookmark_ui_label}"
        exit 1
    fi
done
for applet_bookmark_ui_contract in \
    'active.push("nur Bookmarks");' \
    '["Nur Bookmarks", "nein"]' \
    'const addBookmark = new PopupMenu.PopupMenuItem("Neue Bookmarks anlegen");' \
    'this._createSectionHeading(this._favoritesSection, "Bookmarks")' \
    'this._createSectionStatus(this._favoritesSection, "keine Bookmarks")'; do
    if ! rg -q -F "${applet_bookmark_ui_contract}" "$APPLET_JS"; then
        echo "ERROR: installed applet bookmark UI wording contract is missing: ${applet_bookmark_ui_contract}"
        exit 1
    fi
done
for legacy_bookmark_ui_label in "nur Favoriten" "Nur Favoriten" "Zu Favoriten hinzufügen" 'PopupMenu.PopupMenuItem("Favoriten")' "keine Favoriten"; do
    if rg -q -F "${legacy_bookmark_ui_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet legacy favorite wording remains in visible bookmark UI: ${legacy_bookmark_ui_label}"
        exit 1
    fi
done
for applet_label in "Filme als gesehen markieren" "Filme als ungesehen markieren"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet label is missing: ${applet_label}"
        exit 1
    fi
done
if rg -q '_addFilterActions' "$APPLET_JS"; then
    for installed_filter_label in "Filter" "nach Sender filtern" "nach Genre filtern" "nach Thema filtern" "nach Titel filtern" "nach Thema oder Titel filtern" "nach Irgendwo filtern" "nach Sender und Thema filtern" "nach Sender, und Titel filtern"; do
        if ! rg -q -F "${installed_filter_label}" "$APPLET_JS"; then
            echo "ERROR: installed applet filter label is missing: ${installed_filter_label}"
            exit 1
        fi
    done
    if ! rg -q -F '_applyFilterSettings("theme-title-filter", currentValue("topic") || currentValue("title")' "$APPLET_JS"; then
        echo "ERROR: installed applet filter wiring is missing theme-title OR title action"
        exit 1
    fi
    if ! rg -q -F 'status: "Thema oder Titel"' "$APPLET_JS"; then
        echo "ERROR: installed applet theme-title filter status metadata is missing"
        exit 1
    fi
    if ! rg -q -F 'const value = currentValue("title") || currentValue("topic") || currentValue("genre") || currentValue("date") || currentValue("description");' "$APPLET_JS"; then
        echo "ERROR: installed applet filter wiring is missing somewhere-filter title || topic || genre || date || description"
        exit 1
    fi
    if ! rg -q -F 'status: "Irgendwo"' "$APPLET_JS"; then
        echo "ERROR: installed applet somewhere filter status metadata is missing"
        exit 1
    fi
fi
for applet_history_entry_action in 'const markShown = new PopupMenu.PopupMenuItem("Filme als gesehen markieren");' 'const markUnshown = new PopupMenu.PopupMenuItem("Filme als ungesehen markieren");'; do
    if ! rg -q -F "${applet_history_entry_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet history entry action label is missing: ${applet_history_entry_action}"
        exit 1
    fi
done
for applet_label in "Alles auswählen" "Auswahl umkehren" "Tabelle zurücksetzen" "Alle markierten Audios abspielen" "Markierte Audios speichern" "Film abspielen" "Film speichern" "Filminformation anzeigen" "Thema in die Zwischenablage kopieren" "Audio-URL kopieren" "Titel in die Zwischenablage kopieren" "Blacklist-Eintrag für den Film erstellen" "Thema direkt in die Blacklist einfügen" "Filme als gesehen markieren" "Filme als ungesehen markieren" "Neue Bookmarks anlegen" "Bookmarks löschen"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet label is missing: ${applet_label}"
        exit 1
    fi
done
for applet_result_action in 'const playMovie = new PopupMenu.PopupMenuItem("Film abspielen");' 'const saveMovie = new PopupMenu.PopupMenuItem("Film speichern");' 'const showInfoMovie = new PopupMenu.PopupMenuItem("Filminformation anzeigen");' 'const copyTopic = new PopupMenu.PopupMenuItem("Thema in die Zwischenablage kopieren");' 'const copyAudioUrl = new PopupMenu.PopupMenuItem("Audio-URL kopieren");' 'const copyTitle = new PopupMenu.PopupMenuItem("Titel in die Zwischenablage kopieren");' 'const blacklistMovie = new PopupMenu.PopupMenuItem("Blacklist-Eintrag für den Film erstellen");' 'const blacklistTopic = new PopupMenu.PopupMenuItem("Thema direkt in die Blacklist einfügen");'; do
    if ! rg -q -F "${applet_result_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet result top-level action is missing: ${applet_result_action}"
        exit 1
    fi
done
if ! rg -q -F 'copyAudioUrl.connect("activate", () => this._runResultCopyAudioUrlFirstSelected());' "$APPLET_JS"; then
    echo "ERROR: installed applet top-level copy audio-url action is not wired"
    exit 1
fi
if ! rg -q -F 'this._resultActionCopyAudioUrlFirstSelected = copyAudioUrl;' "$APPLET_JS"; then
    echo "ERROR: installed applet top-level copy audio-url action field is missing"
    exit 1
fi
if ! rg -q -F 'if (this._resultActionCopyAudioUrlFirstSelected) {' "$APPLET_JS"; then
    echo "ERROR: installed applet top-level copy audio-url action is not wired through selection state"
    exit 1
fi
if ! rg -q -F '_runResultCopyAudioUrlFirstSelected()' "$APPLET_JS"; then
    echo "ERROR: installed applet top-level result audio-url copy handler is missing"
    exit 1
fi
if ! rg -q -F 'this._copyToClipboard(selectedItems[0].url, "Audio-URL kopieren");' "$APPLET_JS"; then
    echo "ERROR: installed applet top-level result audio-url copy handler is not using selectedItems[0].url"
    exit 1
fi
python3 - "$APPLET_JS" <<'PY' || exit 1
import re
import sys
from pathlib import Path

source = Path(sys.argv[1]).read_text(encoding="utf-8")

function_match = re.search(
    r'_addBlacklistActions\(menu,\s*item\)\s*\{([\s\S]*?)\n\s*_addCopyFieldAction\(',
    source,
)
if not function_match:
    print("ERROR: installed applet missing _addBlacklistActions(menu, item) implementation")
    raise SystemExit(1)

function_body = function_match.group(1)

submenu_match = re.search(
    r'const (\w+)\s*=\s*new\s+PopupMenu\.PopupSubMenuMenuItem\("Blacklist"\);',
    function_body,
)
if not submenu_match:
    print("ERROR: installed applet missing Blacklist submenu declaration")
    raise SystemExit(1)
blacklist_menu_var = submenu_match.group(1)

if not re.search(rf'menu\.addMenuItem\(\s*{re.escape(blacklist_menu_var)}\s*\)', function_body):
    print("ERROR: installed applet should add Blacklist submenu to menu")
    raise SystemExit(1)

item_checks = {
    "addFull": "Blacklist-Eintrag für das Audio erstellen",
    "addSenderGenre": "Sender und Genre direkt in die Blacklist einfügen",
    "addSenderTopic": "Sender und Thema direkt in die Blacklist einfügen",
    "addTopic": "Thema direkt in die Blacklist einfügen",
    "addTitle": "Titel direkt in die Blacklist einfügen",
    "addThemeTitle": "Thema oder Titel direkt in die Blacklist einfügen",
}
field_contracts = {
    "addFull": ["sender", "genre", "topic", "title"],
    "addSenderGenre": ["sender", "genre", "topic"],
    "addSenderTopic": ["sender", "topic"],
    "addTopic": ["topic"],
    "addTitle": ["title"],
    "addThemeTitle": ["themeTitle"],
}

for handler_name, label in item_checks.items():
    declaration = re.search(
        rf'const\s+{re.escape(handler_name)}\s*=\s*new\s+PopupMenu\.PopupMenuItem\("{re.escape(label)}"\);',
        function_body,
    )
    if not declaration:
        print(f"ERROR: installed applet missing Blacklist submenu item {label}")
        raise SystemExit(1)

    section_start = declaration.start()
    next_decl_match = re.search(
        r'const\s+\w+\s*=\s*new\s+PopupMenu\.PopupMenuItem\(',
        function_body[section_start + len(declaration.group(0)):],
    )
    section_end = len(function_body)
    if next_decl_match:
        section_end = section_start + len(declaration.group(0)) + next_decl_match.start()
    handler_section = function_body[section_start:section_end]

    if not re.search(
        rf'{re.escape(blacklist_menu_var)}\.menu\.addMenuItem\(\s*{re.escape(handler_name)}\s*\)',
        handler_section,
    ):
        print(f"ERROR: installed applet missing Blacklist submenu addMenuItem for {handler_name}")
        raise SystemExit(1)
    if re.search(rf'(?<!\.)menu\.addMenuItem\(\s*{re.escape(handler_name)}\s*\)', handler_section):
        print(f"ERROR: installed applet must not add {handler_name} flat to main menu")
        raise SystemExit(1)
    if not re.search(rf'{re.escape(handler_name)}\.connect\("activate"', handler_section):
        print(f"ERROR: installed applet missing Blacklist _runBlacklistAdd wiring for {handler_name}")
        raise SystemExit(1)

    action_match = re.search(r'_runBlacklistAdd\(item,\s*\{([\s\S]*?)\}\)', handler_section)
    if not action_match:
        print(f"ERROR: installed applet missing _runBlacklistAdd call for {handler_name}")
        raise SystemExit(1)
    action_body = action_match.group(1)
    for field in field_contracts[handler_name]:
        field_escaped = re.escape(field)
        field_pattern = r'(?:\b%s\s*:\s*|(?:^|[\s\n,])%s(?=\s*(?:,|\n|})))' % (field_escaped, field_escaped)
        if not re.search(field_pattern, action_body):
            print(f"ERROR: installed applet missing field {field} for {handler_name}")
            raise SystemExit(1)
PY
for applet_label in "Download starten" "Downloads aktualisieren" "Downloads starten" "Audio (URL) abspielen" "Audioinformation anzeigen" "Download ändern" "Download (URL) kopieren" "Downloads vorziehen" "Downloads zurückstellen" "Downloads stoppen" "Downloads aus Liste entfernen" "Erledigte entfernen"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet label is missing: ${applet_label}"
        exit 1
    fi
done
if ! rg -q -F 'refresh.connect("activate", () => this._runQueueList(true));' "$APPLET_JS"; then
    echo "ERROR: installed applet queue refresh action must reset placed-back entries"
    exit 1
fi
if ! rg -q -F 'args.push("--reset-placed-back");' "$APPLET_JS"; then
    echo "ERROR: installed applet queue refresh path must pass --reset-placed-back to helper"
    exit 1
fi
if ! rg -q -F -- '--reset-placed-back' "$HELPER"; then
    echo "ERROR: installed helper download-list reset flag is missing"
    exit 1
fi
if ! rg -q -F 'new PopupMenu.PopupSubMenuMenuItem("Alle Downloads")' "$APPLET_JS"; then
    echo "ERROR: installed applet is missing queue bulk submenu"
    exit 1
fi
if ! rg -q -F 'const allDownloads = new PopupMenu.PopupSubMenuMenuItem("Alle Downloads");' "$APPLET_JS"; then
    echo "ERROR: installed applet queue bulk submenu declaration is missing"
    exit 1
fi
for applet_queue_bulk_action in \
    'const runAll = new PopupMenu.PopupMenuItem("Alle Downloads starten");' \
    'const stopAll = new PopupMenu.PopupMenuItem("Alle Downloads stoppen");' \
    'const stopQueued = new PopupMenu.PopupMenuItem("Alle wartenden Downloads stoppen");' \
    'const tidyDownloads = new PopupMenu.PopupMenuItem("Liste der Downloads aufräumen");'; do
    if ! rg -q -F "${applet_queue_bulk_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue bulk submenu action is missing or mislabeled: ${applet_queue_bulk_action}"
        exit 1
    fi
done
if ! rg -q -F 'allDownloads.menu.addMenuItem(runAll);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue bulk submenu misses run-all action"
    exit 1
fi
if ! rg -q -F 'allDownloads.menu.addMenuItem(stopAll);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue bulk submenu misses stop-all action"
    exit 1
fi
if ! rg -q -F 'allDownloads.menu.addMenuItem(stopQueued);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue bulk submenu misses pending-stop action"
    exit 1
fi
if ! rg -q -F 'allDownloads.menu.addMenuItem(tidyDownloads);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue bulk submenu misses tidy action"
    exit 1
fi
if ! rg -q -F 'this._queueSection.addMenuItem(allDownloads);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue bulk submenu is not added to queue section"
    exit 1
fi
if rg -q -F 'this._queueSection.addMenuItem(runAll);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Alle Downloads starten\" in submenu"
    exit 1
fi
if rg -q -F 'this._queueSection.addMenuItem(stopAll);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Alle Downloads stoppen\" in submenu"
    exit 1
fi
if rg -q -F 'this._queueSection.addMenuItem(stopQueued);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Alle wartenden Downloads stoppen\" in submenu"
    exit 1
fi
if rg -q -F 'this._queueSection.addMenuItem(tidyDownloads);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Liste der Downloads aufräumen\" in submenu"
    exit 1
fi
if ! rg -q -F 'const clearDone = new PopupMenu.PopupMenuItem("Erledigte entfernen");' "$APPLET_JS"; then
    echo "ERROR: installed applet queue flat done-clear action is missing or mislabeled"
    exit 1
fi
if ! rg -q -F 'this._queueSection.addMenuItem(clearDone);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue flat done-clear action is not added to queue section"
    exit 1
fi
if rg -q -F 'allDownloads.menu.addMenuItem(clearDone);' "$APPLET_JS"; then
    echo "ERROR: installed applet should keep \"Erledigte entfernen\" outside the bulk submenu"
    exit 1
fi
for applet_label in "Downloadfehler anzeigen" "Downloadfehler löschen" "Downloadfehler nicht mehr automatisch anzeigen"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS" "$SETTINGS_SCHEMA"; then
        echo "ERROR: installed download error label is missing: ${applet_label}"
        exit 1
    fi
done
for applet_download_error_detail in 'this._createSectionStatus(this._downloadErrorSection, "Keine Fehler")' '["Titel", item.title || "Eintrag"]' '["Programmausgabe", item.error_stream]'; do
    if ! rg -q -F "${applet_download_error_detail}" "$APPLET_JS"; then
        echo "ERROR: installed download error detail label is missing: ${applet_download_error_detail}"
        exit 1
    fi
done
if rg -q -F 'new PopupMenu.PopupMenuItem("keine Downloadfehler")' "$APPLET_JS"; then
    echo "ERROR: installed download error empty-state label must be ATPlayer-like Keine Fehler"
    exit 1
fi
if rg -q -F 'Fehlerausgabe:' "$APPLET_JS"; then
    echo "ERROR: installed download error stream label must be Programmausgabe"
    exit 1
fi
for applet_selected_action in 'const runSelected = new PopupMenu.PopupMenuItem("Downloads starten");' 'const preferSelected = new PopupMenu.PopupMenuItem("Downloads vorziehen");' 'const putBackSelected = new PopupMenu.PopupMenuItem("Downloads zurückstellen");' 'const cancelSelected = new PopupMenu.PopupMenuItem("Downloads stoppen");' 'const removeSelected = new PopupMenu.PopupMenuItem("Downloads aus Liste entfernen");'; do
    if ! rg -q -F "${applet_selected_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue selected action label is missing: ${applet_selected_action}"
        exit 1
    fi
done
for applet_selected_submenu in \
    'const selectedDownloads = new PopupMenu.PopupSubMenuMenuItem("Downloads");' \
    'selectedDownloads.menu.addMenuItem(preferSelected);' \
    'selectedDownloads.menu.addMenuItem(putBackSelected);' \
    'selectedDownloads.menu.addMenuItem(removeSelected);' \
    'this._queueSection.addMenuItem(selectedDownloads);'; do
    if ! rg -q -F "${applet_selected_submenu}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue selected submenu wiring is missing: ${applet_selected_submenu}"
        exit 1
    fi
done
if rg -q -F 'this._queueSection.addMenuItem(preferSelected);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Downloads vorziehen\" into top-level queue Downloads submenu"
    exit 1
fi
if rg -q -F 'this._queueSection.addMenuItem(putBackSelected);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Downloads zurückstellen\" into top-level queue Downloads submenu"
    exit 1
fi
if rg -q -F 'this._queueSection.addMenuItem(removeSelected);' "$APPLET_JS"; then
    echo "ERROR: installed applet should place \"Downloads aus Liste entfernen\" into top-level queue Downloads submenu"
    exit 1
fi
if ! rg -q -F 'payload.start_now === true' "$APPLET_JS"; then
    echo "ERROR: installed applet does not honor queue edit start_now payload"
    exit 1
fi
if ! rg -q -F "_runQueueRunItem(item);" "$APPLET_JS"; then
    echo "ERROR: installed applet does not start edited queue entry through existing helper"
    exit 1
fi
if ! rg -q -F -- '--start-now=false' "$APPLET_JS"; then
    echo "ERROR: installed applet does not pass explicit start-now argument"
    exit 1
fi
for applet_queue_entry_action in \
    'const queueEntrySelectAll = new PopupMenu.PopupMenuItem("Alles auswählen");' \
    'const queueEntryInvertSelection = new PopupMenu.PopupMenuItem("Auswahl umkehren");' \
    'const remove = new PopupMenu.PopupMenuItem("Downloads aus Liste entfernen");' \
    'const prefer = new PopupMenu.PopupMenuItem("Downloads vorziehen");' \
    'const putBack = new PopupMenu.PopupMenuItem("Downloads zurückstellen");'; do
    if ! rg -q -F "${applet_queue_entry_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue entry action label is missing: ${applet_queue_entry_action}"
        exit 1
    fi
done
for applet_queue_download_submenu in \
    'const queueDownloadActions = new PopupMenu.PopupSubMenuMenuItem("Downloads");' \
    'queueDownloadActions.menu.addMenuItem(remove);' \
    'queueDownloadActions.menu.addMenuItem(prefer);' \
    'queueDownloadActions.menu.addMenuItem(putBack);' \
    'row.menu.addMenuItem(queueDownloadActions);'; do
    if ! rg -q -F "${applet_queue_download_submenu}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue entry downloads submenu wiring is missing: ${applet_queue_download_submenu}"
        exit 1
    fi
done
for applet_queue_stored_submenu in \
    'const queueStoredActions = new PopupMenu.PopupSubMenuMenuItem("Gespeicherte Audios");' \
    'queueStoredActions.menu.addMenuItem(openFile);' \
    'queueStoredActions.menu.addMenuItem(trashFile);' \
    'queueStoredActions.menu.addMenuItem(openFolder);' \
    'row.menu.addMenuItem(queueStoredActions);'; do
    if ! rg -q -F "${applet_queue_stored_submenu}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue entry stored submenu wiring is missing: ${applet_queue_stored_submenu}"
        exit 1
    fi
done
if ! rg -q -P -U '_renderQueue\(items\) \{[\s\S]*?row\.menu\.addMenuItem\(cancel\);[\s\S]*?this\._addWebsiteAction\(row\.menu, item\);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue entry context is missing _addWebsiteAction(row.menu, item)"
    exit 1
fi
if rg -q -F 'row.menu.addMenuItem(openFile);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue entry should not add open stored file directly to row menu"
    exit 1
fi
if rg -q -F 'row.menu.addMenuItem(trashFile);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue entry should not add trash stored file directly to row menu"
    exit 1
fi
if rg -q -F 'row.menu.addMenuItem(openFolder);' "$APPLET_JS"; then
    echo "ERROR: installed applet queue entry should not add open folder directly to row menu"
    exit 1
fi
for applet_queue_entry_action in \
    'const queueEntrySelectAll = new PopupMenu.PopupMenuItem("Alles auswählen");' \
    'queueEntrySelectAll.connect("activate", () => this._runQueueSelectAll());' \
    'const queueEntryInvertSelection = new PopupMenu.PopupMenuItem("Auswahl umkehren");' \
    'queueEntryInvertSelection.connect("activate", () => this._runQueueInvertSelection());' \
    'const queueEntryResetSelection = new PopupMenu.PopupMenuItem("Tabelle zurücksetzen");' \
    'queueEntryResetSelection.connect("activate", () => this._runQueueResetSelection());'; do
    if ! rg -q -F "${applet_queue_entry_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue entry action wiring is missing: ${applet_queue_entry_action}"
        exit 1
    fi
done
for applet_label in "Hilfedialog" "Anleitung im Web" "Blacklist verwalten" "Filtereinstellungen in neuem Filterprofil speichern" "Aktuelles Filterprofil wieder laden" "Filtereinstellungen in aktuellem Filterprofil speichern" "Aktuelles Filterprofil löschen" "Aktuelles Filterprofil umbenennen" "Filterprofile sortieren" "Alle Filterprofile wieder herstellen" "Alle Filterprofile löschen" "Filterprofile in eigenem Fenster anzeigen" "Alle Programmeinstellungen zurücksetzen" "Gibt's ein Update?" "Über dieses Programm"; do
    if ! rg -q -F "new PopupMenu.PopupMenuItem(\"${applet_label}\")" "$APPLET_JS"; then
        echo "ERROR: installed help menu label is missing: ${applet_label}"
        exit 1
    fi
done
for applet_top_action in 'const playSelected = new PopupMenu.PopupMenuItem("Audio (URL) abspielen");' 'const playStoredSelected = new PopupMenu.PopupMenuItem("Gespeichertes Audio (Datei) abspielen");' 'const editSelected = new PopupMenu.PopupMenuItem("Download ändern");' 'const copySelected = new PopupMenu.PopupMenuItem("Download (URL) kopieren");' 'const copyGenreSelected = new PopupMenu.PopupMenuItem("Genre in die Zwischenablage kopieren");' 'const copyTopicSelected = new PopupMenu.PopupMenuItem("Thema in die Zwischenablage kopieren");' 'const copyTitleSelected = new PopupMenu.PopupMenuItem("Titel in die Zwischenablage kopieren");' 'const infoSelected = new PopupMenu.PopupMenuItem("Audioinformation anzeigen");'; do
    if ! rg -q -F "${applet_top_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue top-level selected media action is missing: ${applet_top_action}"
        exit 1
    fi
done
for applet_top_action_wiring in \
    'copyGenreSelected.connect("activate", () => this._runQueueCopyGenreFirstSelected());' \
    'copyTopicSelected.connect("activate", () => this._runQueueCopyTopicFirstSelected());' \
    'copyTitleSelected.connect("activate", () => this._runQueueCopyTitleFirstSelected());'; do
    if ! rg -q -F "${applet_top_action_wiring}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue top-level copy action wiring is missing: ${applet_top_action_wiring}"
        exit 1
    fi
done
for applet_top_action_field in \
    'this._queueActionCopyGenreSelected = copyGenreSelected;' \
    'this._queueActionCopyTopicSelected = copyTopicSelected;' \
    'this._queueActionCopyTitleSelected = copyTitleSelected;'; do
    if ! rg -q -F "${applet_top_action_field}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue top-level copy action field is missing: ${applet_top_action_field}"
        exit 1
    fi
done
for applet_top_action_sensitive in \
    'if (this._queueActionCopyGenreSelected) {' \
    'if (this._queueActionCopyTopicSelected) {' \
    'if (this._queueActionCopyTitleSelected) {'; do
    if ! rg -q -F "${applet_top_action_sensitive}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue top-level copy action sensitivity wiring is missing: ${applet_top_action_sensitive}"
        exit 1
    fi
done
for applet_top_action_payload in \
    'this._copyToClipboard(selectedItems[0].genre, "Genre in die Zwischenablage kopieren");' \
    'this._copyToClipboard(selectedItems[0].topic, "Thema in die Zwischenablage kopieren");' \
    'this._copyToClipboard(selectedItems[0].title, "Titel in die Zwischenablage kopieren");'; do
    if ! rg -q -F "${applet_top_action_payload}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue top-level copy handler is not using the selected queue item payload: ${applet_top_action_payload}"
        exit 1
    fi
done
for applet_result_entry_action in 'const resultEntryResetSelection = new PopupMenu.PopupMenuItem("Tabelle zurücksetzen");' 'resultEntryResetSelection.connect("activate", () => this._runResultResetSelection());'; do
    if ! rg -q -F "${applet_result_entry_action}" "$APPLET_JS"; then
        echo "ERROR: installed applet result entry action wiring is missing: ${applet_result_entry_action}"
        exit 1
    fi
done
for applet_symbol in "_runQueuePlaySelected" "_runQueueOpenStoredSelected" "_runQueueEditSelected" "_runQueueCopySelected" "_runQueueCopyGenreFirstSelected" "_runQueueCopyTopicFirstSelected" "_runQueueCopyTitleFirstSelected" "_runQueueShowInfoFirstSelected" "_runQueueRunSelected" "_runQueuePreferSelected" "_runQueuePutBackSelected" "_queueActionRunSelected" "_queueActionPlaySelected" "_queueActionPlayStoredSelected" "_queueActionEditSelected" "_queueActionCopySelected" "_queueActionCopyGenreSelected" "_queueActionCopyTopicSelected" "_queueActionCopyTitleSelected" "_queueActionShowInfoSelected" "_queueActionPreferSelected" "_queueActionPutBackSelected"; do
    if ! rg -q -F "${applet_symbol}" "$APPLET_JS"; then
        echo "ERROR: installed applet queue selected-run wiring is missing: ${applet_symbol}"
        exit 1
    fi
done
if ! rg -q -F 'const runAllowed = (status === "queued" || status === "error" || status === "cancelled") && !item.placed_back;' "$APPLET_JS"; then
    echo "ERROR: installed applet queue row restart sensitivity is missing"
    exit 1
fi
if ! rg -q -F 'const current = row._atcinnaData;' "$APPLET_JS" || ! rg -q -F 'this._runQueueRunItem(current, null, currentStatus === "error" || currentStatus === "cancelled");' "$APPLET_JS"; then
    echo "ERROR: installed applet queue row restart wiring does not use current pooled row data"
    exit 1
fi
if ! rg -q -F 'this._runQueueRunItem(item, callback, item.status === "error" || item.status === "cancelled")' "$APPLET_JS"; then
    echo "ERROR: installed applet queue batch-run restart wiring is missing"
    exit 1
fi
for applet_label in "Abspielen" "Speichern" "Filminformation anzeigen"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet label is missing: ${applet_label}"
        exit 1
    fi
done
for applet_label in "Filter ein-/ausblenden" "Infos ein-/ausblenden"; do
    if ! rg -q -F "${applet_label}" "$APPLET_JS"; then
        echo "ERROR: installed applet label is missing: ${applet_label}"
        exit 1
    fi
done

if ! python3 "$HELPER" --help >"$TMP_DIR/help.out" 2>&1; then
    echo "ERROR: helper --help failed"
    cat "$TMP_DIR/help.out"
    exit 1
fi
if ! rg -q -F '"download-run"' "$HELPER"; then
    echo "ERROR: installed helper action is missing: download-run"
    exit 1
fi
if ! rg -q -F -- '--restart' "$HELPER"; then
    echo "ERROR: installed helper download-run restart flag is missing"
    exit 1
fi
for helper_action in "download-error-list" "download-error-clear" "download-folder-history-list" "download-folder-history-clear" "blacklist-count" "filter-profile-get" "filter-profile-rename" "filter-profile-remove" "filter-profile-clear" "filter-profile-sort" "filter-profile-reset"; do
    if ! rg -q -F "${helper_action}" "$HELPER"; then
        echo "ERROR: installed helper action is missing: ${helper_action}"
        exit 1
    fi
done
if ! python3 -m py_compile "$SEARCH_DIALOG"; then
    echo "ERROR: py_compile failed for search dialog"
    exit 1
fi
if ! python3 -m py_compile "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: py_compile failed for queue edit dialog"
    exit 1
fi
if ! python3 -m py_compile "$BLACKLIST_DIALOG"; then
    echo "ERROR: py_compile failed for blacklist dialog"
    exit 1
fi
if ! python3 -m py_compile "$FILTER_PROFILES_DIALOG"; then
    echo "ERROR: py_compile failed for filter profiles dialog"
    exit 1
fi
if ! rg -q -F -- "--select-name" "$FILTER_PROFILES_DIALOG"; then
    echo "ERROR: installed filter profiles dialog does not accept a selected profile name"
    exit 1
fi
if ! rg -q -F -- "--rename-name" "$FILTER_PROFILES_DIALOG"; then
    echo "ERROR: installed filter profiles dialog does not accept a profile name for direct rename"
    exit 1
fi
if ! rg -q -F "filter-profile-rename" "$FILTER_PROFILES_DIALOG"; then
    echo "ERROR: installed filter profiles dialog does not rename profiles through helper"
    exit 1
fi
if ! rg -q -F -- "--theme-title" "$HELPER"; then
    echo "ERROR: installed helper does not define --theme-title in help output"
    exit 1
fi
if ! rg -q -F -- "--info-file" "$HELPER"; then
    echo "ERROR: installed helper does not define --info-file in help output"
    exit 1
fi
if ! rg -q -F -- "--download-file-name-template" "$HELPER"; then
    echo "ERROR: installed helper does not define --download-file-name-template"
    exit 1
fi
for blacklist_dialog_label in "Alles auswählen" "Auswahl umkehren" "Tabelle zurücksetzen" "Treffer zählen" "Gelöschte wieder anlegen"; do
    if ! rg -q -F "${blacklist_dialog_label}" "$BLACKLIST_DIALOG"; then
        echo "ERROR: installed blacklist dialog label is missing: ${blacklist_dialog_label}"
        exit 1
    fi
done
for blacklist_dialog_handler in "_set_all_rule_checks" "select_all_rules" "invert_rule_selection" "reset_table_selection" "load_rule_into_form" "count_rule_hits" '"row-activated"'; do
    if ! rg -q -F "${blacklist_dialog_handler}" "$BLACKLIST_DIALOG"; then
        echo "ERROR: installed blacklist dialog selection handler is missing: ${blacklist_dialog_handler}"
        exit 1
    fi
done
if ! rg -q -F "Pfad auswählen" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Pfad auswählen"
    exit 1
fi
if ! rg -q -F "Pfad vorschlagen" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Pfad vorschlagen"
    exit 1
fi
if ! rg -q -F "URL öffnen" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: URL öffnen"
    exit 1
fi
if ! rg -q -F "_run_open_url" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog URL action handler is missing: _run_open_url"
    exit 1
fi
if ! rg -q -F "_xdg_open" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog URL action is missing: _xdg_open"
    exit 1
fi
if ! rg -q -F "subprocess.Popen" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog URL action must launch xdg-open without blocking"
    exit 1
fi
if ! rg -q -F 'Infodatei anlegen: "Name.txt"' "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Infodatei anlegen: \"Name.txt\""
    exit 1
fi
if ! rg -q -F "Dateinamensvorlage" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Dateinamensvorlage"
    exit 1
fi
if ! rg -q -F '("Dateiname",' "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Dateiname"
    exit 1
fi
if ! rg -q -F "noch nicht starten" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: noch nicht starten"
    exit 1
fi
if ! rg -q -F "sofort starten" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: sofort starten"
    exit 1
fi
if ! rg -q -F "Startzeitpunkt:" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Startzeitpunkt:"
    exit 1
fi
if ! rg -q -F "Liste der Pfade löschen" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: Liste der Pfade löschen"
    exit 1
fi
if ! rg -q -F "[ noch frei:" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog label is missing: [ noch frei:"
    exit 1
fi
for forbidden_space_phrase in "reicht nicht" "zu wenig" "nicht genug" "ausreichend" "Kapazität"; do
    if rg -q -F "${forbidden_space_phrase}" "$QUEUE_EDIT_DIALOG"; then
        echo "ERROR: installed queue edit dialog must not evaluate folder size: ${forbidden_space_phrase}"
        exit 1
    fi
done
if ! rg -q -F -- "--info-file" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog argument is missing: --info-file"
    exit 1
fi
if ! rg -q -F -- "--download-file-name-template" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog argument is missing: --download-file-name-template"
    exit 1
fi
if ! rg -q -F 'parser.add_argument("--download-file-name"' "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog argument is missing: --download-file-name"
    exit 1
fi
if ! rg -q -F -- "--start-now" "$QUEUE_EDIT_DIALOG"; then
    echo "ERROR: installed queue edit dialog argument is missing: --start-now"
    exit 1
fi
if ! rg -q -F 'download_update.add_argument("--download-file-name-template"' "$HELPER"; then
    echo "ERROR: installed helper download-update parser is missing --download-file-name-template"
    exit 1
fi
if ! rg -q -F 'download_update.add_argument("--download-file-name"' "$HELPER"; then
    echo "ERROR: installed helper download-update parser is missing --download-file-name"
    exit 1
fi
for queue_edit_dialog_handler in "_select_download_folder" "_propose_download_folder" "_proposed_download_folder" "_sanitize_topic_folder_name" "_load_xdg_download_dir" "_default_download_folder" "_load_folder_history" "_folder_history_choices" "_clear_folder_history" "_refresh_folder_space_label" "_disk_space_target" "_folder_disk_space_label_text" "_run_open_url" "_xdg_open" "subprocess.Popen" "set_selectable" "set_max_width_chars" "Gtk.FileChooserDialog" 'Gtk.FileChooserAction.SELECT_FOLDER' "get_filename()" 'ResponseType.OK' "set_current_folder" "is_dir()" "Gtk.ComboBoxText.new_with_entry" "remove_all()" "download-folder-history-list" "download-folder-history-clear" "xdg-open" "shutil.disk_usage"; do
    if ! rg -q -F "${queue_edit_dialog_handler}" "$QUEUE_EDIT_DIALOG"; then
        echo "ERROR: installed queue edit dialog GTK contract is missing: ${queue_edit_dialog_handler}"
        exit 1
    fi
done

QUEUE_EDIT_DIALOG_SELF_TEST="$(python3 "$QUEUE_EDIT_DIALOG" --self-test)"
if ! echo "$QUEUE_EDIT_DIALOG_SELF_TEST" | jq -e '.status == "ok" and (.gtk3 | type == "boolean") and .helper != ""' >/dev/null; then
    echo "ERROR: installed queue edit dialog self-test failed"
    echo "$QUEUE_EDIT_DIALOG_SELF_TEST"
    exit 1
fi

BLACKLIST_DIALOG_SELF_TEST="$(python3 "$BLACKLIST_DIALOG" --self-test)"
if ! echo "$BLACKLIST_DIALOG_SELF_TEST" | jq -e '.status == "ok" and (.gtk3 | type == "boolean") and .helper != ""' >/dev/null; then
    echo "ERROR: installed blacklist dialog self-test failed"
    echo "$BLACKLIST_DIALOG_SELF_TEST"
    exit 1
fi

FILTER_PROFILES_DIALOG_SELF_TEST="$(python3 "$FILTER_PROFILES_DIALOG" --self-test)"
if ! echo "$FILTER_PROFILES_DIALOG_SELF_TEST" | jq -e '.status == "ok" and (.gtk3 | type == "boolean") and .helper != ""' >/dev/null; then
    echo "ERROR: installed filter profiles dialog self-test failed"
    echo "$FILTER_PROFILES_DIALOG_SELF_TEST"
    exit 1
fi

export XDG_CACHE_HOME="$TMP_DIR/cache"
export XDG_DATA_HOME="$TMP_DIR/data"
mkdir -p "$XDG_CACHE_HOME"
CACHE_FILE="$XDG_CACHE_HOME/atcinna@H234598/audios.xz"
CATALOG_DB="$XDG_CACHE_HOME/atcinna@H234598/catalog.sqlite"
mkdir -p "$(dirname "$CACHE_FILE")"
rm -f "$CATALOG_DB"

TODAY="$(date +%F)"
OLD_DATE="$(date -d '100 days ago' +%F)"
cat > "$TMP_DIR/audios.jsonl" <<JSONL
"Audios":["WDR","Genre","Thema","Kurzmeldung","${TODAY}","12:00","5","12.3","Kurzbeschreibung","https://example.com/stream","https://example.com","true","false"]
"Audios":["","","","Zweite Kurzmeldung","${TODAY}","12:00","12","7.5","Noch eine Kurzbeschreibung","https://example.com/second","https://example.com/second-page","false","true"]
"Audios":["","","","Archivmeldung","${OLD_DATE}","12:00","15","123.4","Alte Beschreibung","https://example.com/old","https://example.com/old-page","false","false"]
JSONL

xz -z -c "$TMP_DIR/audios.jsonl" > "$CACHE_FILE"
python3 - "$CATALOG_DB" <<'PY'
import sqlite3
import sys

connection = sqlite3.connect(sys.argv[1])
connection.executescript(
    """
    CREATE TABLE catalog (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        sender TEXT NOT NULL DEFAULT '',
        genre TEXT NOT NULL DEFAULT '',
        topic TEXT NOT NULL DEFAULT '',
        title TEXT NOT NULL DEFAULT '',
        date TEXT NOT NULL DEFAULT '',
        time TEXT NOT NULL DEFAULT '',
        duration TEXT NOT NULL DEFAULT '',
        description TEXT NOT NULL DEFAULT '',
        url TEXT NOT NULL,
        website TEXT NOT NULL DEFAULT '',
        is_new INTEGER NOT NULL DEFAULT 0,
        podcast INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO catalog (sender, genre, topic, title, date, time, duration, description, url, website, is_new, podcast)
    VALUES ('Alt', 'Alt', 'Alt', 'Alte SQLite ohne Size', '', '', '', '', 'https://example.com/legacy', '', 0, 0);
    """
)
connection.commit()
connection.close()
PY

SEARCH_JSON="$(python3 "$HELPER" search --query "Kurz" --max 1)"
if ! echo "$SEARCH_JSON" | jq -e '.status == "ok" and .count >= 1 and .results[0].title == "Kurzmeldung" and .results[0].size == "12.3" and .results[0].url == "https://example.com/stream"' >/dev/null; then
    echo "ERROR: installed helper search validation failed for fixture"
    echo "$SEARCH_JSON"
    exit 1
fi

SEARCH_JSON_TWO="$(python3 "$HELPER" search --query "Zweite" --max 1)"
if ! echo "$SEARCH_JSON_TWO" | jq -e '.status == "ok" and .count == 1 and .results[0].title == "Zweite Kurzmeldung" and .results[0].sender == "WDR" and .results[0].size == "7.5" and .results[0].url == "https://example.com/second"' >/dev/null; then
    echo "ERROR: installed helper search for second fixture entry failed"
    echo "$SEARCH_JSON_TWO"
    exit 1
fi
if [ ! -f "$CATALOG_DB" ]; then
    echo "ERROR: installed catalog.sqlite was not built from fixture"
    exit 1
fi
python3 - "$CATALOG_DB" <<'PY'
import sqlite3
import sys

with sqlite3.connect(sys.argv[1]) as connection:
    columns = {row[1] for row in connection.execute("PRAGMA table_info(catalog)")}
if "size" not in columns:
    raise SystemExit("installed catalog.sqlite schema is missing size column")
PY

mv "$CACHE_FILE" "$CACHE_FILE.bak"
SEARCH_SQLITE_JSON="$(python3 "$HELPER" search --query "Zweite" --max 1)"
if ! echo "$SEARCH_SQLITE_JSON" | jq -e '.status == "ok" and .count == 1 and .results[0].title == "Zweite Kurzmeldung" and .results[0].size == "7.5"' >/dev/null; then
    echo "ERROR: installed helper should read search results from catalog.sqlite when audios.xz is missing"
    echo "$SEARCH_SQLITE_JSON"
    exit 1
fi
mv "$CACHE_FILE.bak" "$CACHE_FILE"

cp "$CATALOG_DB" "$CATALOG_DB.bak"
printf "not-a-database" > "$CATALOG_DB"
SEARCH_CORRUPT_DB="$(python3 "$HELPER" search --query "Kurz" --max 1)"
if ! echo "$SEARCH_CORRUPT_DB" | jq -e '.status == "ok" and .count >= 1' >/dev/null; then
    echo "ERROR: installed helper should fall back to audios.xz when catalog.sqlite is corrupt"
    echo "$SEARCH_CORRUPT_DB"
    exit 1
fi
mv "$CATALOG_DB.bak" "$CATALOG_DB"

mkdir -p "$XDG_DATA_HOME/atcinna@H234598"
cat > "$XDG_DATA_HOME/atcinna@H234598/bookmarks.json" <<'JSON'
[{"url":"https://example.com/stream"}]
JSON
cat > "$XDG_DATA_HOME/atcinna@H234598/history.json" <<'JSON'
[{"url":"https://example.com/second"}]
JSON

SEARCH_FILTER_TITLE="$(python3 "$HELPER" search --query "Kurz" --title "Zweite Kurzmeldung" --theme-title "Thema" --somewhere "Noch eine Kurzbeschreibung" --max-days 50 --min-duration 1 --max-duration 60 --max 2)"
if ! echo "$SEARCH_FILTER_TITLE" | jq -e '.status == "ok" and .count == 1 and .results[0].title == "Zweite Kurzmeldung" and .results[0].url == "https://example.com/second"' >/dev/null; then
    echo "ERROR: installed helper search filter validation failed for new filter args"
    echo "$SEARCH_FILTER_TITLE"
    exit 1
fi

SEARCH_MAX_DAYS="$(python3 "$HELPER" search --query "Archiv" --max-days 50 --max 2)"
if ! echo "$SEARCH_MAX_DAYS" | jq -e '.status == "ok" and .count == 0 and (.results | length) == 0' >/dev/null; then
    echo "ERROR: installed helper search max-days validation failed"
    echo "$SEARCH_MAX_DAYS"
    exit 1
fi

SEARCH_ONLY_BOOKMARKS="$(python3 "$HELPER" search --query "Kurz" --only-bookmarks --max 2)"
if ! echo "$SEARCH_ONLY_BOOKMARKS" | jq -e '.status == "ok" and .count == 1 and .results[0].url == "https://example.com/stream"' >/dev/null; then
    echo "ERROR: installed helper search only-bookmarks validation failed"
    echo "$SEARCH_ONLY_BOOKMARKS"
    exit 1
fi

BOOKMARK_CLEAR_INSTALL="$(python3 "$HELPER" bookmark-clear)"
if ! echo "$BOOKMARK_CLEAR_INSTALL" | jq -e '.status == "ok" and .removed == 1' >/dev/null; then
    echo "ERROR: installed helper bookmark-clear validation failed"
    echo "$BOOKMARK_CLEAR_INSTALL"
    exit 1
fi
if ! python3 "$HELPER" bookmark-list | jq -e '.status == "ok" and .count == 0' >/dev/null; then
    echo "ERROR: installed helper bookmark list should be empty after bookmark-clear"
    exit 1
fi
cat > "$XDG_DATA_HOME/atcinna@H234598/bookmarks.json" <<'JSON'
[{"url":"https://example.com/stream"}]
JSON

SEARCH_HIDE_HISTORY="$(python3 "$HELPER" search --query "Kurz" --hide-history --max 2)"
if ! echo "$SEARCH_HIDE_HISTORY" | jq -e '.status == "ok" and .count == 1 and .results[0].url == "https://example.com/stream"' >/dev/null; then
    echo "ERROR: installed helper search hide-history validation failed"
    echo "$SEARCH_HIDE_HISTORY"
    exit 1
fi

HISTORY_REMOVE_INSTALL="$(python3 "$HELPER" history-remove --url "https://example.com/second")"
if ! echo "$HISTORY_REMOVE_INSTALL" | jq -e '.status == "ok" and .removed == true' >/dev/null; then
    echo "ERROR: installed helper history-remove validation failed"
    echo "$HISTORY_REMOVE_INSTALL"
    exit 1
fi
if ! python3 "$HELPER" history-list | jq -e '.status == "ok" and ([.results[] | select(.url=="https://example.com/second")] | length == 0)' >/dev/null; then
    echo "ERROR: installed helper history list should not include removed entry"
    exit 1
fi

SEARCH_DURATION_FILTER="$(python3 "$HELPER" search --query "Kurz" --min-duration 10 --max-duration 20 --max 2)"
if ! echo "$SEARCH_DURATION_FILTER" | jq -e '.status == "ok" and .count == 1 and .results[0].title == "Zweite Kurzmeldung" and .results[0].url == "https://example.com/second"' >/dev/null; then
    echo "ERROR: installed helper search duration filter validation failed"
    echo "$SEARCH_DURATION_FILTER"
    exit 1
fi

SEARCH_ONLY_NEW="$(python3 "$HELPER" search --query "Kurz" --only-new --max 2)"
if ! echo "$SEARCH_ONLY_NEW" | jq -e '.status == "ok" and .count == 1 and .results[0].url == "https://example.com/stream" and .results[0].is_new == true' >/dev/null; then
    echo "ERROR: installed helper search only-new validation failed"
    echo "$SEARCH_ONLY_NEW"
    exit 1
fi

SEARCH_PODCAST_ONLY="$(python3 "$HELPER" search --query "Zweite" --podcast-mode only --max 2)"
if ! echo "$SEARCH_PODCAST_ONLY" | jq -e '.status == "ok" and .count == 1 and .results[0].url == "https://example.com/second" and .results[0].podcast == true' >/dev/null; then
    echo "ERROR: installed helper search podcast-mode only validation failed"
    echo "$SEARCH_PODCAST_ONLY"
    exit 1
fi

SEARCH_PODCAST_NONE="$(python3 "$HELPER" search --query "Zweite" --podcast-mode none --max 2)"
if ! echo "$SEARCH_PODCAST_NONE" | jq -e '.status == "ok" and .count == 0' >/dev/null; then
    echo "ERROR: installed helper search podcast-mode none validation failed"
    echo "$SEARCH_PODCAST_NONE"
    exit 1
fi

FILTER_PROFILE_SAVE="$(python3 "$HELPER" filter-profile-save --name "Installtest" --search-query "Kurz" --sender "WDR" --title "Titel" --theme-title "ThemaTitel" --somewhere "Kurz" --blacklist-mode hide --max-hits 5 --max-days 3 --min-duration 5 --max-duration 55 --only-new --only-bookmarks --hide-history --podcast-mode only)"
if ! echo "$FILTER_PROFILE_SAVE" | jq -e '.status == "ok" and .profile.name == "Installtest" and .profile.max_hits == 5 and .profile.title == "Titel" and .profile.theme_title == "ThemaTitel" and .profile.somewhere == "Kurz" and .profile.max_days == 3 and .profile.min_duration == 5 and .profile.max_duration == 55 and .profile.only_new == true and .profile.only_bookmarks == true and .profile.hide_history == true and .profile.podcast_mode == "only"' >/dev/null; then
    echo "ERROR: installed helper filter-profile-save validation failed"
    echo "$FILTER_PROFILE_SAVE"
    exit 1
fi

BLACKLIST_THEME_TITLE_INSTALL_ADD="$(python3 "$HELPER" blacklist-add --theme-title "ZWEITE KURZ")"
if ! echo "$BLACKLIST_THEME_TITLE_INSTALL_ADD" | jq -e '.status == "ok"' >/dev/null; then
    echo "ERROR: installed helper blacklist-add --theme-title failed"
    echo "$BLACKLIST_THEME_TITLE_INSTALL_ADD"
    exit 1
fi
SEARCH_BLACKLIST_THEME_TITLE_INSTALL="$(python3 "$HELPER" search --query "" --blacklist-mode only)"
if ! echo "$SEARCH_BLACKLIST_THEME_TITLE_INSTALL" | jq -e '.status == "ok" and ([.results[] | select(.title=="Zweite Kurzmeldung")] | length) == 1' >/dev/null; then
    echo "ERROR: installed helper theme-title blacklist matching failed"
    echo "$SEARCH_BLACKLIST_THEME_TITLE_INSTALL"
    exit 1
fi
BLACKLIST_COUNT_THEME_TITLE_INSTALL="$(python3 "$HELPER" blacklist-count --theme-title "ZWEITE KURZ" --active false)"
if ! echo "$BLACKLIST_COUNT_THEME_TITLE_INSTALL" | jq -e '.status == "ok" and .count == 1' >/dev/null; then
    echo "ERROR: installed helper blacklist-count should count matching catalog rows"
    echo "$BLACKLIST_COUNT_THEME_TITLE_INSTALL"
    exit 1
fi
if ! python3 "$HELPER" blacklist-remove --theme-title "ZWEITE KURZ" >/dev/null; then
    echo "ERROR: installed helper blacklist-remove --theme-title failed"
    exit 1
fi

BLACKLIST_EXCLUDE_GENRE_INSTALL="$(python3 "$HELPER" blacklist-add --genre "!:Genre")"
if ! echo "$BLACKLIST_EXCLUDE_GENRE_INSTALL" | jq -e '.status == "ok"' >/dev/null; then
    echo "ERROR: installed helper blacklist-add with negated genre failed"
    echo "$BLACKLIST_EXCLUDE_GENRE_INSTALL"
    exit 1
fi
SEARCH_BLACKLIST_EXCLUDE_GENRE_INSTALL="$(python3 "$HELPER" search --query "" --blacklist-mode hide)"
if ! echo "$SEARCH_BLACKLIST_EXCLUDE_GENRE_INSTALL" | jq -e '.status == "ok" and .count == 3' >/dev/null; then
    echo "ERROR: installed helper negated genre blacklist matching failed"
    echo "$SEARCH_BLACKLIST_EXCLUDE_GENRE_INSTALL"
    exit 1
fi
if ! python3 "$HELPER" blacklist-clear >/dev/null; then
    echo "ERROR: installed helper blacklist-clear failed after negated genre validation"
    exit 1
fi

BLACKLIST_REJECT_REGEX_INSTALL="$(python3 "$HELPER" blacklist-add --sender "#:wdr" 2>&1 || true)"
if ! echo "$BLACKLIST_REJECT_REGEX_INSTALL" | jq -e '.status == "error" and (.message | test("not supported"))' >/dev/null; then
    echo "ERROR: installed helper blacklist-add should reject regex prefix '#:'"
    echo "$BLACKLIST_REJECT_REGEX_INSTALL"
    exit 1
fi

BLACKLIST_REJECT_COMBINED_REGEX_INSTALL="$(python3 "$HELPER" blacklist-add --genre "!:#wdr" 2>&1 || true)"
if ! echo "$BLACKLIST_REJECT_COMBINED_REGEX_INSTALL" | jq -e '.status == "error" and (.message | test("not supported"))' >/dev/null; then
    echo "ERROR: installed helper blacklist-add should reject regex prefix '!:#'"
    echo "$BLACKLIST_REJECT_COMBINED_REGEX_INSTALL"
    exit 1
fi

BLACKLIST_EMPTY_NEGATED_INSTALL="$(python3 "$HELPER" blacklist-add --genre "!:" 2>&1 || true)"
if ! echo "$BLACKLIST_EMPTY_NEGATED_INSTALL" | jq -e '.status == "error" and .message == "at least one blacklist field is required"' >/dev/null; then
    echo "ERROR: installed helper blacklist-add should reject empty negated value"
    echo "$BLACKLIST_EMPTY_NEGATED_INSTALL"
    exit 1
fi

BLACKLIST_MODE_HIDE_ONLY_INSTALL="$(python3 "$HELPER" blacklist-add --title "!:Zweite Kurz")"
if ! echo "$BLACKLIST_MODE_HIDE_ONLY_INSTALL" | jq -e '.status == "ok"' >/dev/null; then
    echo "ERROR: installed helper blacklist negation setup for hide/only failed"
    echo "$BLACKLIST_MODE_HIDE_ONLY_INSTALL"
    exit 1
fi
SEARCH_BLACKLIST_ONLY_INSTALL="$(python3 "$HELPER" search --query "" --blacklist-mode only)"
if ! echo "$SEARCH_BLACKLIST_ONLY_INSTALL" | jq -e '.status == "ok" and .count == 2 and all(.results[]; .title != "Zweite Kurzmeldung")' >/dev/null; then
    echo "ERROR: installed helper blacklist mode only failed for negated title rule"
    echo "$SEARCH_BLACKLIST_ONLY_INSTALL"
    exit 1
fi
SEARCH_BLACKLIST_HIDE_INSTALL="$(python3 "$HELPER" search --query "" --blacklist-mode hide)"
if ! echo "$SEARCH_BLACKLIST_HIDE_INSTALL" | jq -e '.status == "ok" and .count == 1 and any(.results[]; .title == "Zweite Kurzmeldung")' >/dev/null; then
    echo "ERROR: installed helper blacklist mode hide failed for negated title rule"
    echo "$SEARCH_BLACKLIST_HIDE_INSTALL"
    exit 1
fi
if ! python3 "$HELPER" blacklist-clear >/dev/null; then
    echo "ERROR: installed helper blacklist-clear failed after hide/only validation"
    exit 1
fi

cat > "$TMP_DIR/installed_atplayer_history.txt" <<'TEXT'
2026-06-05 |#| Theme Installed |#| Titel Installed  |###|  https://example.com/installed/imported
ftp://example.com/installed/skip
https://example.com/installed/existing
TEXT
cat > "$XDG_DATA_HOME/atcinna@H234598/history.json" <<'JSON'
[{"title":"Existing", "sender":"", "genre":"", "topic":"", "date":"2026-01-01", "time":"", "duration":"", "description":"", "url":"https://example.com/installed/existing", "website":"", "timestamp":1}]
JSON
INST_HISTORY_IMPORT="$(python3 "$HELPER" atplayer-history-import --source "$TMP_DIR/installed_atplayer_history.txt" --target history)"
if ! echo "$INST_HISTORY_IMPORT" | jq -e '.status == "ok" and .target == "history" and .imported == 2 and .skipped == 1 and .count == 2' >/dev/null; then
    echo "ERROR: installed history import should dedupe and skip non-http URLs"
    echo "$INST_HISTORY_IMPORT"
    exit 1
fi
INST_HISTORY_LIST="$(python3 "$HELPER" history-list)"
if ! echo "$INST_HISTORY_LIST" | jq -e '.status == "ok" and .results[0].url == "https://example.com/installed/existing" and .results[1].url == "https://example.com/installed/imported"' >/dev/null; then
    echo "ERROR: installed history import should move duplicated URL to front"
    echo "$INST_HISTORY_LIST"
    exit 1
fi
INST_HISTORY_EXPORT="$(python3 "$HELPER" atplayer-history-export --output "$TMP_DIR/installed_history_export.txt" --target history)"
if ! echo "$INST_HISTORY_EXPORT" | jq -e '.status == "ok" and .target == "history" and .exported == 2' >/dev/null; then
    echo "ERROR: installed history export should write HTTP-only entries"
    echo "$INST_HISTORY_EXPORT"
    exit 1
fi
INST_ROUNDTRIP_EXPORT="$(python3 "$HELPER" atplayer-history-export --output "$TMP_DIR/installed_roundtrip.txt" --target history)"
if ! echo "$INST_ROUNDTRIP_EXPORT" | jq -e '.status == "ok" and .exported == 2 and .skipped == 0' >/dev/null; then
    echo "ERROR: installed history export roundtrip base should include exported entries"
    echo "$INST_ROUNDTRIP_EXPORT"
    exit 1
fi
cat > "$XDG_DATA_HOME/atcinna@H234598/history.json" <<'JSON'
[]
JSON
INST_ROUNDTRIP_IMPORT="$(python3 "$HELPER" atplayer-history-import --source "$TMP_DIR/installed_roundtrip.txt" --target history)"
if ! echo "$INST_ROUNDTRIP_IMPORT" | jq -e '.status == "ok" and .target == "history" and .imported == 2 and .skipped == 0' >/dev/null; then
    echo "ERROR: installed history import roundtrip should restore entries"
    echo "$INST_ROUNDTRIP_IMPORT"
    exit 1
fi

cat > "$TMP_DIR/installed_atplayer_bookmark.txt" <<'TEXT'
https://example.com/installed/bookmark/1
ftp://example.com/installed/bookmark/skip
https://example.com/installed/bookmark/2
TEXT
cat > "$XDG_DATA_HOME/atcinna@H234598/bookmarks.json" <<'JSON'
[]
JSON
INST_BOOKMARK_IMPORT="$(python3 "$HELPER" atplayer-history-import --source "$TMP_DIR/installed_atplayer_bookmark.txt" --target bookmarks)"
if ! echo "$INST_BOOKMARK_IMPORT" | jq -e '.status == "ok" and .target == "bookmarks" and .imported == 2 and .skipped == 1' >/dev/null; then
    echo "ERROR: installed bookmark import should skip non-http URLs"
    echo "$INST_BOOKMARK_IMPORT"
    exit 1
fi
INST_BOOKMARK_EXPORT="$(python3 "$HELPER" atplayer-history-export --output "$TMP_DIR/installed_bookmark_export.txt" --target bookmarks)"
if ! echo "$INST_BOOKMARK_EXPORT" | jq -e '.status == "ok" and .target == "bookmarks" and .exported == 2' >/dev/null; then
    echo "ERROR: installed bookmark export should include imported entries"
    echo "$INST_BOOKMARK_EXPORT"
    exit 1
fi

RESTART_QUEUE_DOWNLOAD_DIR="$TMP_DIR/installed-queue-restart-downloads"
RESTART_QUEUE_HTTP_DIR="$TMP_DIR/installed-queue-restart-http"
RESTART_QUEUE_XDG_DATA_HOME="$TMP_DIR/installed-queue-restart-data"
mkdir -p "$RESTART_QUEUE_DOWNLOAD_DIR" "$RESTART_QUEUE_HTTP_DIR" "$RESTART_QUEUE_XDG_DATA_HOME/atcinna@H234598"
printf 'restart error fixture\n' > "$RESTART_QUEUE_HTTP_DIR/error.mp3"
printf 'restart cancelled fixture\n' > "$RESTART_QUEUE_HTTP_DIR/cancelled.mp3"
printf 'restart placed-back fixture\n' > "$RESTART_QUEUE_HTTP_DIR/placed-back.mp3"
python3 - "$RESTART_QUEUE_HTTP_DIR" "$TMP_DIR/installed-queue-restart.port" >"$TMP_DIR/installed-queue-restart.log" 2>&1 <<'PY' &
import functools
import http.server
import socketserver
import sys

directory = sys.argv[1]
port_file = sys.argv[2]
handler = functools.partial(http.server.SimpleHTTPRequestHandler, directory=directory)

with socketserver.TCPServer(("127.0.0.1", 0), handler) as httpd:
    with open(port_file, "w", encoding="utf-8") as handle:
        handle.write(str(httpd.server_address[1]))
    httpd.serve_forever()
PY
RESTART_QUEUE_SERVER_PID=$!
cleanup_restart_queue_server() {
    if kill -0 "$RESTART_QUEUE_SERVER_PID" >/dev/null 2>&1; then
        kill "$RESTART_QUEUE_SERVER_PID" >/dev/null 2>&1 || true
        wait "$RESTART_QUEUE_SERVER_PID" >/dev/null 2>&1 || true
    fi
}
trap 'cleanup_restart_queue_server; cleanup' EXIT
RESTART_QUEUE_HTTP_PORT=""
for _ in $(seq 1 50); do
    if [[ -f "$TMP_DIR/installed-queue-restart.port" ]]; then
        RESTART_QUEUE_HTTP_PORT="$(cat "$TMP_DIR/installed-queue-restart.port")"
    fi
    if [[ -n "$RESTART_QUEUE_HTTP_PORT" ]]; then
        break
    fi
    sleep 0.1
done
if [[ -z "$RESTART_QUEUE_HTTP_PORT" ]]; then
    echo "ERROR: installed restart queue HTTP server did not start"
    cat "$TMP_DIR/installed-queue-restart.log"
    exit 1
fi
RESTART_QUEUE_ERROR_URL="http://127.0.0.1:${RESTART_QUEUE_HTTP_PORT}/error.mp3"
RESTART_QUEUE_CANCELLED_URL="http://127.0.0.1:${RESTART_QUEUE_HTTP_PORT}/cancelled.mp3"
RESTART_QUEUE_PLACED_BACK_URL="http://127.0.0.1:${RESTART_QUEUE_HTTP_PORT}/placed-back.mp3"
cat > "$RESTART_QUEUE_XDG_DATA_HOME/atcinna@H234598/download-queue.json" <<JSON
[
  {
    "title": "Installed restart error",
    "sender": "",
    "genre": "",
    "topic": "",
    "url": "$RESTART_QUEUE_ERROR_URL",
    "website": "",
    "folder": "$RESTART_QUEUE_DOWNLOAD_DIR",
    "timestamp": 50,
    "status": "error",
    "path": "",
    "error": "kaputt",
    "placed_back": false
  },
  {
    "title": "Installed restart cancelled",
    "sender": "",
    "genre": "",
    "topic": "",
    "url": "$RESTART_QUEUE_CANCELLED_URL",
    "website": "",
    "folder": "$RESTART_QUEUE_DOWNLOAD_DIR",
    "timestamp": 51,
    "status": "cancelled",
    "path": "",
    "error": "abgebrochen",
    "placed_back": false
  },
  {
    "title": "Installed restart placed-back",
    "sender": "",
    "genre": "",
    "topic": "",
    "url": "$RESTART_QUEUE_PLACED_BACK_URL",
    "website": "",
    "folder": "$RESTART_QUEUE_DOWNLOAD_DIR",
    "timestamp": 52,
    "status": "error",
    "path": "",
    "error": "zurueckgestellt",
    "placed_back": true
  }
]
JSON
INST_RESTART_NO_RESTART="$(XDG_DATA_HOME="$RESTART_QUEUE_XDG_DATA_HOME" python3 "$HELPER" download-run --url "$RESTART_QUEUE_ERROR_URL")"
if ! echo "$INST_RESTART_NO_RESTART" | jq -e --arg url "$RESTART_QUEUE_ERROR_URL" '.status == "ok" and .url == $url and .state == "not-queued"' >/dev/null; then
    echo "ERROR: installed helper download-run should reject error entry without restart"
    echo "$INST_RESTART_NO_RESTART"
    exit 1
fi
INST_RESTART_ERROR="$(XDG_DATA_HOME="$RESTART_QUEUE_XDG_DATA_HOME" python3 "$HELPER" download-run --url "$RESTART_QUEUE_ERROR_URL" --restart)"
if ! echo "$INST_RESTART_ERROR" | jq -e --arg url "$RESTART_QUEUE_ERROR_URL" '.status == "ok" and .result.status == "finished" and .result.url == $url and (.result.path | length > 0)' >/dev/null; then
    echo "ERROR: installed helper download-run --restart did not restart error entry"
    echo "$INST_RESTART_ERROR"
    exit 1
fi
INST_RESTART_FINISHED="$(XDG_DATA_HOME="$RESTART_QUEUE_XDG_DATA_HOME" python3 "$HELPER" download-run --url "$RESTART_QUEUE_ERROR_URL" --restart)"
if ! echo "$INST_RESTART_FINISHED" | jq -e --arg url "$RESTART_QUEUE_ERROR_URL" '.status == "ok" and .url == $url and .state == "not-queued"' >/dev/null; then
    echo "ERROR: installed helper download-run --restart should reject finished entry"
    echo "$INST_RESTART_FINISHED"
    exit 1
fi
INST_RESTART_CANCELLED="$(XDG_DATA_HOME="$RESTART_QUEUE_XDG_DATA_HOME" python3 "$HELPER" download-run --url "$RESTART_QUEUE_CANCELLED_URL" --restart)"
if ! echo "$INST_RESTART_CANCELLED" | jq -e --arg url "$RESTART_QUEUE_CANCELLED_URL" '.status == "ok" and .result.status == "finished" and .result.url == $url and (.result.path | length > 0)' >/dev/null; then
    echo "ERROR: installed helper download-run --restart did not restart cancelled entry"
    echo "$INST_RESTART_CANCELLED"
    exit 1
fi
INST_RESTART_PLACED_BACK="$(XDG_DATA_HOME="$RESTART_QUEUE_XDG_DATA_HOME" python3 "$HELPER" download-run --url "$RESTART_QUEUE_PLACED_BACK_URL" --restart)"
if ! echo "$INST_RESTART_PLACED_BACK" | jq -e --arg url "$RESTART_QUEUE_PLACED_BACK_URL" '.status == "ok" and .url == $url and .state == "not-queued"' >/dev/null; then
    echo "ERROR: installed helper download-run --restart should reject placed-back entry"
    echo "$INST_RESTART_PLACED_BACK"
    exit 1
fi
INST_RESTART_LIST="$(XDG_DATA_HOME="$RESTART_QUEUE_XDG_DATA_HOME" python3 "$HELPER" download-list)"
if ! echo "$INST_RESTART_LIST" | jq -e --arg error "$RESTART_QUEUE_ERROR_URL" --arg cancelled "$RESTART_QUEUE_CANCELLED_URL" '.status == "ok" and (.results | map(select(.url == $error and .status == "finished" and .path != "" and .error == "" and .placed_back == false)) | length == 1) and (.results | map(select(.url == $cancelled and .status == "finished" and .path != "" and .error == "" and .placed_back == false)) | length == 1)' >/dev/null; then
    echo "ERROR: installed restart queue state did not persist correctly"
    echo "$INST_RESTART_LIST"
    exit 1
fi

SEARCH_DIALOG_SELF_TEST="$(python3 "$SEARCH_DIALOG" --self-test)"
if ! echo "$SEARCH_DIALOG_SELF_TEST" | jq -e '.status == "ok" and (.gtk3 | type == "boolean")' >/dev/null; then
    echo "ERROR: installed search dialog self-test failed"
    echo "$SEARCH_DIALOG_SELF_TEST"
    exit 1
fi

echo "validate-installed ok"
