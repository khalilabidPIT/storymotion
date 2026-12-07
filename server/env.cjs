/**
 * StoryMotion configuration from environment variables.
 *
 * Settings are named STORYMOTION_<NAME>. The pre-rename STORYLINE_<NAME> spelling is
 * still read as a fallback (with a one-time warning) so existing shells and scripts
 * keep working; it will be removed in a later release.
 */
const log = require("./log.cjs");

const PREFIX = "STORYMOTION_";
const LEGACY_PREFIX = "STORYLINE_";
const warned = new Set();

/** The value of STORYMOTION_<name> (or legacy STORYLINE_<name>) in `source`, else undefined. */
function env(name, source = process.env) {
  const value = source[PREFIX + name];
  if (value !== undefined && value !== "") return value;
  const legacy = source[LEGACY_PREFIX + name];
  if (legacy !== undefined && legacy !== "") {
    if (!warned.has(name)) {
      warned.add(name);
      log.warn("deprecated_setting", {
        setting: LEGACY_PREFIX + name,
        message: `${LEGACY_PREFIX}${name} is deprecated; rename it to ${PREFIX}${name}.`,
      });
    }
    return legacy;
  }
  return undefined;
}

module.exports = { env, PREFIX, LEGACY_PREFIX };
