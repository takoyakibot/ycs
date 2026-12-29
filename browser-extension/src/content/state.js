const state = {
  // Video element & time sync
  videoElement: null,
  timeUpdateInterval: null,
  videoDuration: 0,
  videoListenerTarget: null,

  // Volume graph
  volumeGraphContainer: null,
  volumeCanvas: null,
  volumeCtx: null,
  volumeData: [],
  volumeDataVideoId: null,
  spectralData: [],
  isGraphVisible: false,
  zoomIndex: 0,
  lastSaveTime: 0,
  isRelativeVolumeMode: false,
  graphBaseHeightPx: 60,
  graphHeightStepPx: 20,

  // Audio analysis
  audioContext: null,
  analyserNode: null,
  gainNode: null,
  mediaElementSource: null,
  isScanning: false,
  backgroundScanVideoId: null,
  scanInterval: null,
  scanVisibilityHandler: null,
  originalPlaybackRate: 1,
  audioInitialized: false,

  // Auto-scan (playlist)
  isAutoScanMode: false,
  autoScanStopRequested: false,

  // List scan
  isListScanMode: false,
  listScanProceeding: false,
  listScanPanel: null,
  listScanPanelVisible: false,

  // Detected timestamps
  detectedTimestamps: [],

  // Timestamp editor
  tsMarkers: [],
  selectedMarkerId: null,
  nextMarkerId: 1,
  tsHistoryUndo: [],
  tsHistoryRedo: [],
  lastHistoryTag: null,
  lastHistoryTime: 0,
  tsZeroPad: false,
  tsEditorMode: 'marker',

  // Embedded UI
  embeddedUIVisible: true,
  embeddedTriggerButton: null,

  // Chat heatmap
  chatHeatmapBuckets: [],
  chatHeatmapLoaded: false,
  chatHeatmapDuration: 0,

  // Subtitle
  currentSubtitles: [],
  currentCaptionTracks: [],
  pageBridgeReady: null,

  // API（api.js の loadYcsApiSettings で設定する）
  ycsServerUrl: null,
};

export default state;
