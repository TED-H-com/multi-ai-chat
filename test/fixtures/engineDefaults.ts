// A content script that keeps every engine default, including heuristic send
// confirmation and the default prompt injector, for tests of those defaults.
import { createContentScript } from '../../src/content/base';

createContentScript({
  provider: 'grok',
  inputSelectors: ['textarea'],
  sendButtonSelectors: ['button'],
  responseSelectors: ['.answer'],
  loginDetector: () => true,
});
