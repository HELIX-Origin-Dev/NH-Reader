/**
 * English message catalogue — the source of truth for message keys.
 *
 * `Messages` is derived from this object, and every other locale file is
 * typed as `Messages`, so a missing or misspelled key is a **compile error**.
 * One file per locale keeps each language self-contained and auditable; the
 * registry in `../index.ts` is the only place that knows them all.
 *
 * Values are plain strings, or **plural forms** for count-bearing messages —
 * selected per locale with `Intl.PluralRules`. Locales implement the plural
 * categories *their language* needs (Czech: one/few/many; Arabic: zero/one/
 * two/few/many/other; Japanese: other only); a test enforces completeness.
 */
export type PluralForms = Partial<Record<Intl.LDMLPluralRule, string>> & { other: string };
export type MessageValue = string | PluralForms;
export const en = {
  'nav.library': 'Library',
  'nav.browse': 'Browse',
  'nav.settings': 'Settings',

  'window.minimize': 'Minimize',
  'window.maximize': 'Maximize',
  'window.close': 'Close',

  'bridge.heading': 'Desktop bridge unavailable',
  'bridge.body':
    'The preload script did not expose the desktop bridge. This is expected when rendering the UI in a plain browser; desktop features are disabled.',

  'library.title': 'Library',
  'library.body':
    'Favourites, reading history, custom collections and offline downloads live here.',

  'browse.popularTitle': 'Browse — Popular',
  'browse.latestTitle': 'Browse — Latest',
  'browse.searchTitle': 'Browse — Search',
  'browse.tagTitle': 'Browse — Tag',
  'browse.queryLabel': 'Query',
  'browse.tagLabel': 'Tag id',
  'browse.body': 'Gallery grids for this feed render here.',
  'browse.searchPlaceholder': 'Search…',
  'browse.sort': 'Sort',
  'browse.sortDate': 'Newest',
  'browse.sortPopular': 'Popular',
  'browse.sortPopularToday': 'Popular today',
  'browse.sortPopularWeek': 'Popular this week',
  'browse.sortPopularMonth': 'Popular this month',
  'browse.prev': 'Previous',
  'browse.next': 'Next',
  'browse.loading': 'Loading…',
  'browse.error': 'Could not load this feed.',
  'browse.retry': 'Retry',
  // Count last: numerals decline the noun in many languages; trailing count
  // stays grammatical everywhere.
  'browse.hiddenByFilters': 'Hidden by filters: {count}',

  'gallery.title': 'Gallery {id}',
  'gallery.idLabel': 'Gallery id',
  'gallery.body': 'Cover, tags, comments and the download action render here.',
  'gallery.openReader': 'Open reader',
  'gallery.download': 'Download',
  'gallery.read': 'Read',
  'gallery.comments': 'Comments',
  'gallery.commentsEmpty': 'No comments yet.',
  'gallery.commentsError': 'Could not load comments.',
  'gallery.more': 'Load more',
  'gallery.favoritesCount': 'Favourites: {count}',
  'gallery.uploaded': 'Uploaded',
  'gallery.tags': 'Tags',
  'gallery.downloading': 'Downloading…',
  'gallery.downloaded': 'Downloaded',
  'tags.artist': 'Artist',
  'tags.group': 'Group',
  'tags.parody': 'Parody',
  'tags.character': 'Character',
  'tags.tag': 'Tags',
  'tags.language': 'Language',
  'tags.category': 'Category',

  'reader.title': 'Reader — gallery {id}, page {page}',
  'reader.sourceLabel': 'Source',
  'reader.sourceOnline': 'online',
  'reader.sourceOffline': 'offline (downloaded)',
  'reader.body': 'Page canvas, modes and preload render here.',
  'reader.backToGallery': 'Back to gallery',

  'settings.title': 'Settings',
  'settings.body':
    'Filter profiles, reader, downloads and privacy/PIN panels render here.',
  'settings.language': 'Language',
  'settings.version': 'Version',
  'settings.platform': 'Platform',
  'settings.quit': 'Quit',

  'library.tab.favourites': 'Favourites',
  'library.tab.history': 'History',
  'library.tab.collections': 'Collections',
  'library.tab.downloads': 'Downloads',
  'library.favourites.empty': 'No favourites yet.',
  'library.history.empty': 'Nothing read yet.',
  'library.collections.empty': 'No collections yet.',
  'library.downloads.empty': 'No downloads yet.',
  'library.favourites.remove': 'Remove',
  'library.history.clear': 'Clear history',
  'library.history.resume': 'Resume at page {page}',
  'library.collections.create': 'New collection',
  'library.collections.namePlaceholder': 'Collection name',
  'library.collections.rename': 'Rename',
  'library.collections.delete': 'Delete',
  'library.collections.itemCount': { one: '{count} item', other: '{count} items' },
  'library.downloads.openFolder': 'Open folder',
  'library.downloads.remove': 'Remove',
  'library.downloads.readOffline': 'Read offline',
  'library.downloads.cancel': 'Cancel',
  'library.downloads.retry': 'Retry',
  // Two counters in one phrase cannot carry correct plural grammar in every
  // language — the page unit lives in `library.pageCount`; this stays neutral.
  'library.downloads.progress': '{done} / {total}',
  'library.downloads.status.queued': 'Queued',
  'library.downloads.status.downloading': 'Downloading',
  'library.downloads.status.retrying': 'Retrying',
  'library.downloads.status.packing': 'Packing',
  'library.downloads.status.completed': 'Completed',
  'library.downloads.status.error': 'Error',
  'library.downloads.status.cancelled': 'Cancelled',
  'library.pageCount': { one: '{count} page', other: '{count} pages' },

  'settings.filters.title': 'Filters',
  'settings.filters.hardHide': 'Hide filtered galleries entirely',
  'settings.filters.syncBlacklist': 'Sync with account blacklist',
  'settings.filters.active': 'Active tag rules',
  'settings.filters.empty': 'No tag rules yet — click any tag to filter or block it.',
  'settings.filters.hint': 'Click a tag to cycle: filter → block → off',
  'settings.filters.stateFilter': 'filter',
  'settings.filters.stateBlock': 'block',
  'settings.filters.requiredLanguage': 'Required language',
  'settings.filters.excludedLanguages': 'Excluded languages',
  'settings.filters.minPages': 'Minimum pages',
  'settings.filters.maxPages': 'Maximum pages',
  'settings.filters.keywords': 'Muted keywords (comma separated)',
  'settings.filters.profiles': 'Filter profiles',
  'settings.filters.save': 'Save as profile',
  'settings.filters.apply': 'Apply',
  'settings.filters.rename': 'Rename',
  'settings.filters.delete': 'Delete',
  'settings.filters.namePlaceholder': 'Profile name',
  'settings.filters.langAll': 'All languages',
  'settings.filters.langEnglish': 'English',
  'settings.filters.langJapanese': '日本語',
  'settings.filters.langChinese': '中文',

  'settings.reader.title': 'Reader',
  'settings.reader.mode': 'Reading mode',
  'settings.reader.modeSingle': 'Single page',
  'settings.reader.modeDouble': 'Double page',
  'settings.reader.modeWebtoon': 'Webtoon',
  'settings.reader.direction': 'Reading direction',
  'settings.reader.directionLtr': 'Left to right',
  'settings.reader.directionRtl': 'Right to left',
  'settings.reader.fit': 'Fit',
  'settings.reader.fitWidth': 'Fit width',
  'settings.reader.fitHeight': 'Fit height',
  'settings.reader.fitOriginal': 'Original size',
  'settings.reader.preload': 'Preload pages',
  'settings.reader.pageNumbers': 'Show page numbers',
  'settings.reader.background': 'Background',
  'settings.reader.bgObsidian': 'Obsidian',
  'settings.reader.bgSlate': 'Slate',
  'settings.reader.bgBlack': 'Black',

  'settings.downloads.title': 'Downloads',
  'settings.downloads.format': 'Format',
  'settings.downloads.formatFolder': 'Folder',
  'settings.downloads.formatCbz': 'CBZ archive',
  'settings.downloads.dir': 'Download folder',
  'settings.downloads.choose': 'Choose…',
  'settings.downloads.concurrency': 'Parallel downloads',
  'settings.downloads.throttle': 'Speed limit (KB/s, 0 = unlimited)',
  'settings.downloads.retries': 'Retries',
  'settings.downloads.retryDelay': 'Retry delay (seconds)',

  'settings.privacy.title': 'Privacy',
  'settings.privacy.sfwBlur': 'Blur explicit content',
  'settings.privacy.bossKey': 'Boss key',
  'settings.privacy.pin': 'PIN protection',
  'settings.privacy.pinPlaceholder': '4+ digits',
  'settings.privacy.setPin': 'Set PIN',
  'settings.privacy.verifyPin': 'Check PIN',
  'settings.privacy.clearPin': 'Clear PIN',
  'settings.privacy.pinOk': 'PIN correct',
  'settings.privacy.pinBad': 'PIN incorrect',
};

export type MessageKey = keyof typeof en;

/**
 * Every locale implements exactly these keys. Values are plain strings or
 * plural forms — the key set is enforced by types, the plural-category
 * completeness by tests.
 */
export type Messages = Record<MessageKey, MessageValue>;
