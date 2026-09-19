import { runCode } from './services/CodeRunnerService.js';
runCode("javascript", "console.log(123);").then(console.log).catch(console.error);
