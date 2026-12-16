const { withAppBuildGradle } = require('expo/config-plugins');

const CMAKE_ARG_MARKER = 'CMAKE_OBJECT_PATH_MAX=245';

/**
 * Ensures CMake shortens deeply nested Windows C++ autolinking object paths so
 * Ninja builds stay below Windows MAX_PATH (260 characters).
 */
function withCmakeObjectPathMax(config) {
  return withAppBuildGradle(config, (modConfig) => {
    const contents = modConfig.modResults.contents;
    if (contents.includes(CMAKE_ARG_MARKER)) {
      return modConfig;
    }

    const needle = '        buildConfigField "String", "REACT_NATIVE_RELEASE_LEVEL"';
    const idx = contents.indexOf(needle);
    if (idx === -1) {
      return modConfig;
    }

    const lineEnd = contents.indexOf('\n', idx);
    if (lineEnd === -1) {
      return modConfig;
    }

    const injection =
      '\n        externalNativeBuild {\n' +
      '            cmake {\n' +
      '                arguments "-DCMAKE_OBJECT_PATH_MAX=245"\n' +
      '            }\n' +
      '        }';

    modConfig.modResults.contents =
      contents.slice(0, lineEnd) + injection + contents.slice(lineEnd);
    return modConfig;
  });
}

module.exports = withCmakeObjectPathMax;
