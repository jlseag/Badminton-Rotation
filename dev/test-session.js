/* Session sync: one night, two devices, one of which has a dead battery.

   The question every case asks is the one a host would ask: after I switch
   devices, is tonight still tonight? And the one that matters most is case
   4 -- the dead phone, charged and opened later, holding taps that never
   left it. If that phone is allowed to push, it erases everything played
   after the handover. A test suite for this feature that does not contain
   that case is not testing the feature. */
load('dev/harness-sync.js');

var pass = 0, fail = 0;
function ok(label, cond, detail){
  if (cond) { pass++; print('  ok   ' + label); }
  else { fail++; print('  FAIL ' + label + (detail ? '  -> ' + detail : '')); }
}

/* Tonight, as the app would hold it: a lineup, a court in play, a result in. */
function playNight(dev, names, opts){
  opts = opts || {};
  dev.S.players = names.map(function(n, i){
    return { id: 'p' + i, name: n, tier: 'int', away: false, qg: 0, lastPlayed: 0 };
  });
  dev.S.sid     = opts.sid || 'night-1';
  dev.S.started = true;
  dev.S.courts  = [{ a: ['p0','p1'], b: ['p2','p3'], game: 1 }];
  dev.S.matches = opts.matches || [];
  dev.save();
  settle();
}
function matchCount(dev){ return (dev.S.matches || []).length }
function srvMatches(server){
  var s = server.sess(); return s ? (s.data.matches || []).length : -1;
}

var server = makeServer();

/* ── 1. the night reaches the server at all ──────────────────────────── */
print('\n1. A night in progress is saved');
server.reset();
var phone = makeDevice(server, 'phone');
phone.sync.signIn('host-1');
playNight(phone, ['Budi','Sari','Adi','Tono']);
settle();
ok('the server has the night', server.sess() !== null);
ok('with the lineup', server.sess() && server.sess().data.players.length === 4,
   server.sess() && server.sess().data.players.length);
ok('and the court in play', server.sess() && server.sess().data.courts.length === 1);
ok('revision starts at 1', server.sess() && server.sess().rev === 1);

/* ── 2. a result is entered, and travels ─────────────────────────────── */
print('\n2. A result entered mid-night is saved too');
phone.S.matches = [{ at: 1, court: 0, a: ['p0','p1'], b: ['p2','p3'],
                     winner: 'a', winScore: 21, loseScore: 17 }];
phone.save(); settle();
ok('the server has the result', srvMatches(server) === 1, srvMatches(server));
ok('and moved on a revision', server.sess().rev === 2, server.sess().rev);

/* ── 3. the battery dies, the laptop picks it up ─────────────────────── */
print('\n3. The host switches devices and carries on');
var laptop = makeDevice(server, 'laptop');
laptop.sync.signIn('host-1');
laptop.sync.spull(); settle();
ok('the laptop has tonight', laptop.S.started === true);
ok('the same four players', (laptop.S.players || []).length === 4,
   (laptop.S.players || []).length);
ok('the court as it stood', (laptop.S.courts || []).length === 1);
ok('and the result already played', matchCount(laptop) === 1, matchCount(laptop));
ok('it did not push anything back', server.sess().rev === 2, server.sess().rev);

/* The night continues on the laptop. */
laptop.S.matches = laptop.S.matches.concat([
  { at: 2, court: 0, a:['p0','p2'], b:['p1','p3'], winner:'b', winScore:21, loseScore:9 }]);
laptop.save(); settle();
ok('the laptop can play on', srvMatches(server) === 2, srvMatches(server));

/* ── 4. the dead phone comes back ────────────────────────────────────── */
print('\n4. The dead phone is charged and opened later');
/* It still holds its own version of the night: one match, and taps that
   never uploaded. Its base revision is two behind. */
phone.S.matches = phone.S.matches.concat([
  { at: 99, court: 1, a:['p0','p3'], b:['p1','p2'], winner:'a', winScore:21, loseScore:5 }]);
phone.save(); settle();

function ats(dev){ return (dev.S.matches || []).map(function(m){ return m.at }).join(',') }
ok('its push was refused', server.log.srejects >= 1, server.log.srejects);
ok('the laptop night SURVIVED', srvMatches(server) === 2, srvMatches(server));
/* Counted, this passes for the wrong reason: the phone's own dead branch is
   also two matches long. Assert WHICH matches, or the test is decoration. */
ok('the phone shows the laptop\'s night, not its own', ats(phone) === '1,2', ats(phone));
ok('the dead branch is gone',
   (phone.S.matches || []).every(function(m){ return m.at !== 99 }));
ok('and the phone agrees with the server',
   matchCount(phone) === srvMatches(server), ats(phone));

/* ── 5. a new night replaces, it does not argue ──────────────────────── */
print('\n5. New session starts a new night');
var before = server.sess().rev;
playNight(phone, ['Budi','Sari','Adi','Tono'], { sid: 'night-2', matches: [] });
settle();
ok('the server took the new night', server.sess().sid === 'night-2', server.sess().sid);
ok('the scoreboard is empty', srvMatches(server) === 0, srvMatches(server));
ok('and the revision restarted', server.sess().rev === 1, server.sess().rev);

/* ── 6. no signal, then signal ───────────────────────────────────────── */
print('\n6. A night played with no signal catches up');
server.reset();
var alone = makeDevice(server, 'alone');
alone.sync.signIn('host-1');
server.fail = true;
playNight(alone, ['Budi','Sari','Adi','Tono'], { sid: 'night-3' });
alone.S.matches = [{ at: 1, court:0, a:['p0','p1'], b:['p2','p3'],
                     winner:'a', winScore:21, loseScore:12 }];
alone.save(); settle();
ok('nothing reached the server', server.sess() === null);
ok('but the night is intact on the device', matchCount(alone) === 1);
server.fail = false;
alone.sync.spush(true); settle();
ok('and it lands when signal returns', srvMatches(server) === 1, srvMatches(server));

/* ── 7. an untouched install must not plant an empty night ───────────── */
print('\n7. A fresh install does not clobber a real night');
server.reset();
var owner = makeDevice(server, 'owner');
owner.sync.signIn('host-1');
playNight(owner, ['Budi','Sari','Adi','Tono'], { sid: 'night-4' });
settle();
var fresh = makeDevice(server, 'fresh');
fresh.sync.signIn('host-1');
fresh.sync.spull(); settle();
ok('the real night stands', server.sess().sid === 'night-4', server.sess().sid);
ok('and the fresh device adopted it', (fresh.S.players || []).length === 4,
   (fresh.S.players || []).length);

/* ── 8. a quiet save costs nothing ───────────────────────────────────── */
print('\n8. Saving without changing anything sends nothing');
var sp = server.log.spushes;
owner.save(); settle();
owner.save(); settle();
ok('no push for an unchanged night', server.log.spushes === sp, server.log.spushes);

/* ── 9. a night that predates session ids ────────────────────────────
   Every host already running a night has no sid, so this is not an edge
   case, it is the whole installed base on upgrade day. The id has to be
   minted AND written: minted in memory only, each reload makes a new one,
   the signature never settles, and -- the part that matters -- the server
   reads every reload as a brand new night, resets the revision and
   replaces the document. That is the dead-phone guard switched off. */
print('\n9. A night from before session ids');
server.reset();
var legacy = makeDevice(server, 'legacy');
legacy.sync.signIn('host-1');
legacy.S.players = ['Budi','Sari','Adi','Tono'].map(function(n,i){
  return { id:'p'+i, name:n, tier:'int', away:false, qg:0, lastPlayed:0 }; });
legacy.S.started = true;
legacy.S.sid = '';                      // as it would load from storage
legacy.S.courts = [{ a:['p0','p1'], b:['p2','p3'], game:1 }];
legacy.S.matches = [{ at:1, court:0, a:['p0','p1'], b:['p2','p3'],
                      winner:'a', winScore:21, loseScore:14 }];
legacy.save(); settle();

var mintedSid = legacy.S.sid;
ok('an id was minted', !!mintedSid, mintedSid);
ok('and WRITTEN to storage, not just held in memory',
   (JSON.parse(legacy.ls.getItem('badminton_rotation_v1') || '{}').sid || '') === mintedSid,
   JSON.parse(legacy.ls.getItem('badminton_rotation_v1') || '{}').sid);
ok('the night reached the server', srvMatches(server) === 1, srvMatches(server));
ok('the status settled instead of sticking',
   legacy.sync.status() === 'saved', legacy.sync.status());

/* A REAL reload: a fresh app instance on the storage the last one left.
   Same instance would keep S.sid in memory and prove nothing. */
var revBefore = server.sess().rev, sidBefore = server.sess().sid;
var reloaded = makeDevice(server, 'legacy', legacy.store);
reloaded.sync.signIn('host-1');
reloaded.sync.spush(false); settle();
ok('the reload kept the same id', reloaded.S.sid === mintedSid,
   reloaded.S.sid + ' vs ' + mintedSid);
ok('the server still sees ONE night', server.sess().sid === sidBefore,
   server.sess().sid + ' vs ' + sidBefore);
ok('and the revision was not reset to 1',
   server.sess().rev === revBefore, server.sess().rev + ' vs ' + revBefore);
ok('the night itself is intact', srvMatches(server) === 1, srvMatches(server));

print('\n' + pass + ' passed' + (fail ? ', ' + fail + ' FAILED' : ''));
if (fail) quit(1);
