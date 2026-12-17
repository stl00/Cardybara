// The accounts smoke reads mailed codes from wrangler's mail files (scripts/mail-code.mjs). Nightly run 49946203966
// (#1187) failed because the reset mail's file was looked at while still empty, marked seen and never read again.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mailCodeReader} from '../scripts/mail-code.mjs';

const tempDir=t=>{const d=mkdtempSync(join(tmpdir(),'cardybara-mail-'));t.after(()=>rmSync(d,{recursive:true,force:true}));return d;};

test('a mail file that is still empty on the first look is read again once written', async t=>{
 const dir=tempDir(t),sub=join(dir,'miniflare-x','email-text');mkdirSync(sub,{recursive:true});
 const mail=mailCodeReader(dir,{tries:40,intervalMs:10});
 const file=join(sub,'reset@cardybara.localhost.txt');
 writeFileSync(file,'');
 setTimeout(()=>writeFileSync(file,'Your Cardybara password reset code is 482913.'),60);
 assert.equal(await mail.next(),'482913');
});

test('files already there are ignored and each code is returned once', async t=>{
 const dir=tempDir(t);
 writeFileSync(join(dir,'old.txt'),'old code 111111');
 const mail=mailCodeReader(dir,{tries:5,intervalMs:5});
 writeFileSync(join(dir,'signup.txt'),'sign-up code 222222');
 assert.equal(await mail.next(),'222222');
 await assert.rejects(mail.next(),/no mail with a code/);
 writeFileSync(join(dir,'reset.txt'),'reset code 333333');
 assert.equal(await mail.next(),'333333');
});
