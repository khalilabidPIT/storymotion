"use strict";
/**
 * A fresh LibreOffice user profile for one conversion (007-keep-original-slides, research R2).
 * Each conversion gets its own profile folder, so conversions can run side by side and
 * nothing is shared between uploads. The settings lock the converter down: macros never
 * run, and linked or remote content is never fetched.
 */
const fs = require("node:fs");
const path = require("node:path");
const { pathToFileURL } = require("node:url");

const prop = (itemPath, name, type, value) =>
  `<item oor:path="${itemPath}"><prop oor:name="${name}" oor:op="fuse"><value>${value}</value></prop></item>`;

/** registrymodifications.xcu: the settings LibreOffice reads from the profile at start. */
const SETTINGS = `<?xml version="1.0" encoding="UTF-8"?>
<oor:items xmlns:oor="http://openoffice.org/2001/registry" xmlns:xs="http://www.w3.org/2001/XMLSchema" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
${[
  // Macro security "Very high" (3): only signed macros from trusted places; and none at all.
  prop("/org.openoffice.Office.Common/Security/Scripting", "MacroSecurityLevel", "int", 3),
  prop("/org.openoffice.Office.Common/Security/Scripting", "DisableMacrosExecution", "boolean", "true"),
  // Never fetch linked pictures or other content from outside the file.
  prop("/org.openoffice.Office.Common/Security/Scripting", "BlockUntrustedRefererLinks", "boolean", "true"),
  prop("/org.openoffice.Office.Common/Security", "BlockUntrustedRefererLinks", "boolean", "true"),
  // Never update links when loading (0 = never).
  prop("/org.openoffice.Office.Common/Load", "UpdateLinkMode", "int", 0),
  // No first-start wizard, tips or update checks.
  prop("/org.openoffice.Setup/Office", "ooSetupInstCompleted", "boolean", "true"),
  prop("/org.openoffice.Office.Common/Misc", "FirstRun", "boolean", "false"),
  prop("/org.openoffice.Office.Common/Misc", "ShowTipOfTheDay", "boolean", "false"),
  prop("/org.openoffice.Office.Jobs/Jobs/org.openoffice.Office.Jobs:Job['UpdateCheck']/Arguments", "AutoCheckEnabled", "boolean", "false"),
].join("\n")}
</oor:items>
`;

/**
 * Write the profile into `dir` and return the file:/// URL to pass as
 * `-env:UserInstallation=<url>` (forward slashes, percent-encoded, Windows drives included).
 */
function writeProfile(dir) {
  fs.mkdirSync(path.join(dir, "user"), { recursive: true });
  fs.writeFileSync(path.join(dir, "user", "registrymodifications.xcu"), SETTINGS);
  return pathToFileURL(dir).href;
}

module.exports = { writeProfile, SETTINGS };
