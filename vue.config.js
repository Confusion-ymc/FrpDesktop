module.exports = {
  pluginOptions: {
    electronBuilder: {
      mainProcessFile: 'src/background.js',
      mainProcessWatch: ['src/background.js'],
      preload: 'src/preload.js'
    }
  }
}