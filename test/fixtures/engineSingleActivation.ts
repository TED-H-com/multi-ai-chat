// A content script that confirms a send by a single activation and keeps the
// engine defaults for draft preservation and the prompt injector.
import { createContentScript } from '../../src/content/base';

createContentScript({
  provider: 'grok',
  inputSelectors: ['textarea'],
  sendButtonSelectors: ['button'],
  responseSelectors: ['.answer'],
  loginDetector: () => true,
  sendConfirmation: 'single-activation',
});
