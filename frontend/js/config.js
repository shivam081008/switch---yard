/**
 * Single place for values that are edited per deployment.
 */
export const APP_CONFIG = Object.freeze({
  appName: "Switchyard",
  /* Set this to the public source repository. Empty hides the footer link. */
  repoUrl: "",
  /* Absolute public address used for canonical, Open Graph and sitemap URLs. */
  siteUrl: "",
  schemaVersion: 7,
  maxImportBytes: 5 * 1024 * 1024,
  maxImportedChats: 1000,
  maxMessagesPerChat: 5000,
  maxMessageChars: 200000,
  maxTitleChars: 200,
  maxKeyChars: 500,
  maxBaseUrlChars: 2048,
  maxContextWindow: 2000000,
  minContextWindow: 1000,
  maxImageBytes: 8 * 1024 * 1024,
  maxImagePromptChars: 4000,
  maxImagesPerRequest: 4,
  defaultImageStorageLimit: 200 * 1024 * 1024,
});
