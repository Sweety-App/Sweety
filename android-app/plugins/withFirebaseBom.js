
const { withProjectBuildGradle } = require('expo/config-plugins');

module.exports = function withFirebaseBom(config) {
    return withProjectBuildGradle(config, (config) => {
        const marker = '// Firebase BoM compatibility override';

        if (!config.modResults.contents.includes(marker)) {
            config.modResults.contents += `

${marker}
project.ext {
  set('react-native', [versions: [firebase: [bom: '34.19.0']]])
}
`;
        }

        return config;
    });
};
