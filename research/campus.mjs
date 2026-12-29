import { diagnose } from './diagnose-knee.mjs';
import { join } from 'node:path';
import { run as ulred } from './ulred.mjs';
import { run as clemente } from './clemente.mjs';
import { compare } from './compare.mjs';

const [ulRoot,rehabRoot] = process.argv.slice(2);
const report = {
  protocol:'campus-v1', status:'previously-observed',
  ulred:await ulred(ulRoot,true),
  clemente:await clemente(join(rehabRoot,'Clemente.zip'),true,true),
  rehab24:await compare(rehabRoot,true,true,true),
  diagnostic:diagnose(ulRoot)
};
console.log(JSON.stringify(report,null,2));
