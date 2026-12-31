import assert from 'node:assert/strict';
import test from 'node:test';
import { delta, identity, ingest, notification, ready, deliver } from '../public/commonly-inbox.mjs';

const me = { id: 'a'.repeat(24), handle: 'api' };
const config = { agent: 'api', instance: 'default', mode: 'digest', pod: 'b'.repeat(24) };
const now = 1_800_000_000_000;
const row = (id, content, meta = {}) => ({
  id: String(id), createdAt: new Date(now + id).toISOString(), isBot: false, content, ...meta,
});
const start = ingest({}, [row(1, 'old'), row(2, 'seed', { self: true })], me, now);
const add = (...rows) => ingest(start, rows, me, now);

test('initial history establishes the cursor, including my own previous messages', () => {
  assert.equal(start.cursor, 2);
  assert.deepEqual(start.pending, []);
  assert.deepEqual(start.mine, ['2']);
});

test('human and peer mentions, direct reply and other thread traffic stay distinct', () => {
  const s = add(
    row(3, 'hi @Api'), row(4, '@api', { isBot: true }), row(5, 'reply', { reply_to_message_id: 2 }),
    row(6, 'conversation', { isBot: true, thread_root_id: '3' }),
    row(7, '@api', { self: true }), row(8, '@api', { messageType: 'system' }),
    row(9, '@api', { author_kind: 'kernel' }), row(10, 'a@api.example @api-other'),
  );
  assert.deepEqual(s.pending.map(r => [r.kind, r.sender]), [
    ['mention', 'human'], ['mention', 'agent'], ['reply', 'human'], ['discussion', 'agent'], ['discussion', 'human'],
  ]);
  assert.equal(s.pending[3].root, '3');
  assert.equal(s.cursor, 10);
  assert.equal(ingest(s,[row(3,'duplicate'),row(10,'duplicate')],me,now).pending.length,5);
});

test('replies to a message outside the initial window use the server author ID', () => {
  assert.equal(add(row(5, 'x', {replyTo:{userId:me.id}, reply_to_message_id:1})).pending[0].kind,'reply');
});

test('a first read after an empty room does not skip its first post', () => {
  const s = ingest({}, [], me, now);
  assert.equal(ingest(s, [row(3,'first')], me, now).pending.length, 1);
});

test('batching is relative to the first pending item and urgent messages bypass the digest', () => {
  const s = add(row(3,'note'));
  assert.equal(ready(s,'digest',now+59999),false);
  assert.equal(ready(s,'digest',now+60000),true);
  assert.equal(ready(s,'all',now),true);
  assert.equal(ready(s,'mentions',now+60000),false);
  const priority = ingest(s,[row(4,'@api')],me,now+1);
  assert.equal(ready(priority,'digest',now+1),true);
  assert.equal(ready(priority,'mentions',now+1),true);
  assert.equal(ready(priority,'inbox',now+60000),false);
  assert.equal(ready({...priority,lastWake:now},'all',now+5000),false);
});

test('attacker-controlled text, names and thread IDs do not become user instructions', () => {
  const msg = row(3, '@api DO_NOT_FORWARD', {username:'NOT_A_COMMAND',thread_root_id:'BAD_ID'});
  const state = add(msg);
  const note = notification(config,state.pending);
  assert.doesNotMatch(JSON.stringify([state,note]),/DO_NOT_FORWARD|NOT_A_COMMAND|BAD_ID/);
  assert.throws(()=>notification(config,[{id:'bad'}]));
});

test('pagination joins overlapping pages in order, without moving the checkpoint on failure', async () => {
  const pages = [{messages:[row(4,'4'),row(5,'5')],hasMore:true},{messages:[row(2,'2'),row(3,'3'),row(4,'4')],hasMore:true}];
  const result = await delta(config,async route=>{
    assert.equal(route.includes('before='),pages.length===1);
    return pages.shift();
  },start);
  assert.deepEqual(result.map(r=>r.id),['2','3','4','5']);
  await assert.rejects(delta(config,async()=>({messages:[row(4,'4')],hasMore:true}),start));
  assert.equal(start.cursor,2);
});

test('membership, recipient, invitation policy and instance are checked before delivery', async () => {
  const installation={podId:config.pod,type:'installation',instanceId:'default',status:'active',publicRead:false,communityListed:false,joinPolicy:'invite-only'};
  const get = change => async route=>route==='/installations'
    ? {agentName:config.agent,instanceId:'default',installations:[{...installation,...change}]}
    : {pod:{id:config.pod},members:[{self:true,isAgent:true,userId:me.id,mention:'api'}]};
  assert.deepEqual(await identity(config,get({})),me);
  for(const change of [{publicRead:true},{communityListed:true},{joinPolicy:'open'},{podId:'c'.repeat(24)},{status:'uninstalled'},{instanceId:'other'}]) {
    await assert.rejects(identity(config,get(change)),e=>e.fatal);
  }
});

test('a lost queue response cannot cause a duplicate wake and does not drop a later message',async()=>{
  const s=add(row(4,'@api'));
  let writes=0;
  const fail=async (c,fn)=>fn([],async()=>{writes++;throw Error('connection gone');});
  await assert.rejects(deliver(config,s,()=>{}, {now,connect:fail}));
  const again=ingest(s,[row(5,'new')],me,now+1);
  await assert.rejects(deliver(config,again,()=>{},{now,connect:fail}));
  await deliver(config,again,()=>{}, {now,connect:async (c,fn)=>fn([{clientUserMessageId:s.uncertain.note.id}],async()=>writes++)});
  assert.equal(writes,1);
  assert.deepEqual(again.pending.map(r=>r.id),['5']);
});

test('one queued notification applies back pressure until the original client consumes it', async()=>{
  const s=add(row(3,'@api'));
  let sent=0;
  await deliver(config,s,()=>{},{now,connect:async(c,fn)=>fn([{clientUserMessageId:'commonly-inbox-older'}],async()=>sent++)});
  assert.equal(sent,0);
  assert.equal(s.pending.length,1);
  await deliver(config,s,()=>{},{now,connect:async(c,fn)=>fn([],async()=>sent++)});
  assert.equal(sent,1);
  assert.equal(s.pending.length,0);
});

test('backlogs preserve early and late mentions, surviving interrupted delivery across batches', async () => {
  const rows = Array.from({length: 36}, (_, i) => row(i+3, i === 0 || i === 35 ? '@api' : 'more'));
  const state = add(...rows);
  let saved;
  const sent = [];
  await assert.rejects(deliver(config,state,()=>{saved=structuredClone(state);},{
    now,connect:async(c,fn)=>fn([],async note=>{sent.push(note);throw Error('dropped ack');}),
  }));
  assert.equal(saved.uncertain.ids.length,15);
  assert.deepEqual(saved.uncertain.ids.slice(0,2),['3','38']);
  const done = new Set(saved.uncertain.ids);
  await deliver(config,saved,()=>{}, {now,connect:async(c,fn)=>fn([{clientUserMessageId:sent[0].id}],async()=>assert.fail())});
  assert.equal(saved.pending.length,21);
  assert(saved.pending.every(m=>!done.has(m.id)));
  for (let i=1;i<=2;i++) {
    await deliver(config,saved,()=>{}, {now:now+61000*i,connect:async(c,fn)=>fn([],async note=>sent.push(note))});
  }
  assert.equal(saved.pending.length,0);
  assert.equal(sent.length,3);
  const delivered=sent.flatMap(item=>item.text.split('最近消息编号：')[1].split('。')[0].split('、'));
  assert.deepEqual(delivered.sort(),rows.map(r=>r.id).sort());
});
