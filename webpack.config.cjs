const path = require('path');
const CopyWebpackPlugin = require('copy-webpack-plugin');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');

module.exports = (_env, { mode } = {}) => ({
  devtool: mode === 'development' ? 'cheap-module-source-map' : false,
  entry: {
    react: ['react', 'react-dom/client', 'react/jsx-runtime'],
    sidepanel: { import: './src/sidepanel/index.tsx', dependOn: 'react' },
    background: './src/background/service-worker.ts',
    'content/chatgpt': './src/content/chatgpt.ts',
    'content/claude': './src/content/claude.ts',
    'content/gemini': './src/content/gemini.ts',
    'content/grok': './src/content/grok.ts',
    'content/meta': './src/content/meta.ts',
  },
  output: {
    path: path.resolve(__dirname, 'dist'),
    filename: '[name].js',
    clean: true,
  },
  module: {
    rules: [
      {
        test: /\.tsx?$/,
        use: 'ts-loader',
        exclude: /node_modules/,
      },
      {
        test: /\.css$/,
        use: [MiniCssExtractPlugin.loader, 'css-loader', 'postcss-loader'],
      },
    ],
  },
  resolve: {
    extensions: ['.tsx', '.ts', '.js'],
    alias: {
      '@shared': path.resolve(__dirname, 'src/shared'),
      '@sidepanel': path.resolve(__dirname, 'src/sidepanel'),
    },
  },
  plugins: [
    new CopyWebpackPlugin({
      patterns: [
        { from: "src/sidepanel/index.html", to: "sidepanel.html" },
        { from: 'public', to: '.' },
      ],
    }),
    new MiniCssExtractPlugin({
      filename: '[name].css',
    }),
  ],
  optimization: {
    splitChunks: false,
  },
});
