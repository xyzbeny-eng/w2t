import test from 'node:test';
import assert from 'node:assert/strict';
import { RoomManager, WorldChatManager } from './rooms';

test('joinMember assigns host to first member and emits distinct join messages', () => {
  const manager = new RoomManager();
  const a = manager.joinMember('ROOM1', 'u_host', 'Marco', 1000);
  assert.equal(a.member.isHost, true);
  assert.equal(a.room.hostId, 'u_host');
  assert.match(a.joinedSystemMsg?.text || '', /Marco joined as host/);

  const b = manager.joinMember('ROOM1', 'u_guest', 'Bianca', 2000);
  assert.equal(b.member.isHost, false);
  assert.equal(b.room.hostId, 'u_host');
  assert.match(b.joinedSystemMsg?.text || '', /Bianca joined the room/);
});

test('removeMember promotes earliest remaining member to host and announces handoff', () => {
  const manager = new RoomManager();
  manager.joinMember('ROOM2', 'u_1', 'Marco', 1000);
  manager.joinMember('ROOM2', 'u_2', 'Bianca', 2000);
  manager.joinMember('ROOM2', 'u_3', 'Jay', 3000);

  const res = manager.removeMember('ROOM2', 'u_1', 4000);
  assert.equal(res.leftMember?.name, 'Marco');
  assert.equal(res.promotedHost?.id, 'u_2');
  assert.equal(res.room?.hostId, 'u_2');
  assert.equal(res.room?.members.get('u_2')?.isHost, true);
  assert.equal(res.room?.members.get('u_3')?.isHost, false);
  assert.equal(res.leftSystemMsg?.text, 'Marco left · Bianca is now host');
});

test('non-host 0:00 playback:update does not rewind room playback while host is deep into a movie', () => {
  const manager = new RoomManager();
  manager.joinMember('ROOM3', 'u_host', 'Marco', 1000);
  manager.joinMember('ROOM3', 'u_guest', 'Bianca', 2000);

  // Host plays at 45:00 (2700s)
  const hostPlay = manager.updatePlayback('ROOM3', { isPlaying: true, positionSec: 2700 }, 3000, 'u_host');
  assert.equal(hostPlay?.positionSec, 2700);
  assert.equal(hostPlay?.version, 2);

  // Joiner tries to emit accidental play at 0:00 two seconds later
  const accidentalZero = manager.updatePlayback('ROOM3', { isPlaying: true, positionSec: 0 }, 5000, 'u_guest');
  assert.equal(accidentalZero, null);

  // Snapshot must remain around 2702s, never 0s
  const snap = manager.getRoomSnapshot('ROOM3', 5000);
  assert.ok(snap);
  assert.ok(snap.playback.positionSec >= 2701.5);
  assert.equal(snap.playback.isPlaying, true);
});

test('heartbeatPlayback tracks host live position and ignores non-host heartbeats', () => {
  const manager = new RoomManager();
  manager.joinMember('ROOM4', 'u_host', 'Marco', 1000);
  manager.joinMember('ROOM4', 'u_guest', 'Bianca', 2000);
  manager.updatePlayback('ROOM4', { isPlaying: true, positionSec: 5400 }, 3000, 'u_host');

  // Non-host heartbeat rejected
  assert.equal(
    manager.heartbeatPlayback('ROOM4', 'u_guest', { isPlaying: true, positionSec: 0 }, 5000),
    null,
  );

  // Host buffered 3s so real position is 5402 instead of expected 5405 -> triggers broadcast sync
  const hb = manager.heartbeatPlayback('ROOM4', 'u_host', { isPlaying: true, positionSec: 5402 }, 8000);
  assert.ok(hb);
  assert.equal(hb.shouldBroadcast, true);
  assert.equal(hb.playback.positionSec, 5402);
});

test('getLiveRooms reports active rooms with hostName, mediaTitle, and skips idle/empty rooms', () => {
  const manager = new RoomManager();

  // Room with member but no media yet -> skipped from live carousel
  manager.joinMember('IDLE01', 'u_idle', 'Lia', 1000);

  // Active live room with 2 viewers
  manager.joinMember('LIVE01', 'u_host1', 'Kael', 1000);
  manager.joinMember('LIVE01', 'u_guest1', 'Mina', 1500);
  manager.changeMedia(
    'LIVE01',
    {
      id: 'm1',
      title: 'Dune: Part Two',
      poster: 'https://example.com/dune.jpg',
      subjectType: 1,
      season: 1,
      episode: 1,
      sourceIndex: 0,
      useProxy: false,
      selectedSubtitleId: null,
    },
    2000,
  );
  manager.updatePlayback('LIVE01', { isPlaying: true, positionSec: 120 }, 2500, 'u_host1');

  const live = manager.getLiveRooms();
  assert.equal(live.length, 1);
  assert.equal(live[0].roomCode, 'LIVE01');
  assert.equal(live[0].hostName, 'Kael');
  assert.equal(live[0].memberCount, 2);
  assert.equal(live[0].mediaTitle, 'Dune: Part Two');
  assert.equal(live[0].isPlaying, true);
});

test('WorldChatManager deduplicates messages and merges lobby + room users cleanly', () => {
  const manager = new RoomManager();
  const world = new WorldChatManager();

  manager.joinMember('LIVE02', 'u_host2', 'Ken', 1000);
  manager.changeMedia(
    'LIVE02',
    {
      id: 's1',
      title: 'Solo Leveling',
      poster: 'https://example.com/sl.jpg',
      subjectType: 2,
      season: 2,
      episode: 4,
      sourceIndex: 0,
      useProxy: false,
      selectedSubtitleId: null,
    },
    2000,
  );

  const online = world.buildOnlineUsers(
    [
      { memberId: 'u_host2', name: 'Ken', roomCode: 'LIVE02', connectedAtMs: 900 },
      { memberId: 'u_lobby', name: 'Tala', connectedAtMs: 1100 },
      { memberId: 'u_lobby', name: 'Tala', connectedAtMs: 1200 },
    ],
    manager,
  );

  assert.equal(online.length, 2);
  assert.equal(online[0].memberId, 'u_host2');
  assert.equal(online[0].isHost, true);
  assert.equal(online[0].watchingTitle, 'Solo Leveling');
  assert.equal(online[1].memberId, 'u_lobby');
  assert.equal(online[1].roomCode, undefined);

  const first = world.appendMessage({
    id: 'w_1',
    senderId: 'u_lobby',
    senderName: 'Tala',
    senderColor: '#3B82F6',
    text: 'pajoin naman sa movie!',
    timestamp: 3000,
    kind: 'chat',
  });
  const dup = world.appendMessage({
    id: 'w_1',
    senderId: 'u_lobby',
    senderName: 'Tala',
    senderColor: '#3B82F6',
    text: 'pajoin naman sa movie!',
    timestamp: 3001,
    kind: 'chat',
  });
  assert.ok(first);
  assert.equal(dup, null);
  assert.equal(world.getMessages().length, 1);
});

test('Room host can toggle Public/Private and enforce maxMembers viewer capacity', () => {
  const manager = new RoomManager();
  manager.joinMember('PRIV01', 'u_host', 'Marco', 1000);
  manager.changeMedia(
    'PRIV01',
    {
      id: 'm1',
      title: 'Secret Movie Night',
      poster: 'https://example.com/sm.jpg',
      subjectType: 1,
      season: 1,
      episode: 1,
      sourceIndex: 0,
      useProxy: false,
      selectedSubtitleId: null,
    },
    1100,
  );

  // Initially public & listed
  assert.equal(manager.getLiveRooms().length, 1);
  assert.equal(manager.getRoomSnapshot('PRIV01')?.settings.isPublic, true);
  assert.equal(manager.getRoomSnapshot('PRIV01')?.settings.maxMembers, 0);

  // Non-host cannot change room settings
  assert.equal(manager.updateSettings('PRIV01', 'u_stranger', { isPublic: false, maxMembers: 2 }, 1200), null);

  // Host sets room to Private with max 2 viewers
  const updated = manager.updateSettings('PRIV01', 'u_host', { isPublic: false, maxMembers: 2 }, 1300);
  assert.ok(updated);
  assert.equal(updated.settings.isPublic, false);
  assert.equal(updated.settings.maxMembers, 2);

  // Private room disappears from World Chat live rooms and hides title in public info
  assert.equal(manager.getLiveRooms().length, 0);
  assert.equal(manager.getPublicRoomInfo('PRIV01').isPublic, false);
  assert.equal(manager.getPublicRoomInfo('PRIV01').mediaTitle, undefined);

  // Second viewer fits cleanly
  const second = manager.joinMember('PRIV01', 'u_guest1', 'Bianca', 1400);
  assert.equal(second.rejected, undefined);

  // Reconnect/rename by existing member is still allowed when room is at capacity
  const reconnect = manager.joinMember('PRIV01', 'u_guest1', 'Bianca B', 1450);
  assert.equal(reconnect.rejected, undefined);

  // Third distinct viewer is rejected as full
  const third = manager.joinMember('PRIV01', 'u_guest2', 'Jay', 1500);
  assert.equal(third.rejected, 'full');
  assert.equal(manager.getRoomSnapshot('PRIV01')?.members.length, 2);

  // Host switches back to Public with max 4 -> reappears in World Chat with maxMembers and lets Jay in
  manager.updateSettings('PRIV01', 'u_host', { isPublic: true, maxMembers: 4 }, 1600);
  const live = manager.getLiveRooms();
  assert.equal(live.length, 1);
  assert.equal(live[0].maxMembers, 4);
  assert.equal(manager.joinMember('PRIV01', 'u_guest2', 'Jay', 1700).rejected, undefined);
  assert.equal(manager.getRoomSnapshot('PRIV01')?.members.length, 3);
});

test('only the current host can play/pause, seek, or change media in a room', () => {
  const manager = new RoomManager();
  manager.joinMember('HOST01', 'u_host', 'Marco', 1000);
  manager.joinMember('HOST01', 'u_guest', 'Bianca', 1500);

  const movieA = {
    id: 'm1',
    title: 'Movie A',
    poster: 'https://example.com/a.jpg',
    subjectType: 1 as const,
    season: 1,
    episode: 1,
    sourceIndex: 0,
    useProxy: false,
    selectedSubtitleId: null,
  };
  const movieB = { ...movieA, id: 'm2', title: 'Movie B' };

  // Host can load media, play, and seek
  assert.ok(manager.changeMedia('HOST01', movieA, 2000, 'u_host'));
  assert.ok(manager.updatePlayback('HOST01', { isPlaying: true, positionSec: 120 }, 2500, 'u_host'));
  assert.ok(manager.seekPlayback('HOST01', 300, 3000, 'u_host'));

  // Guest cannot pause, forward/seek, or hijack the movie
  assert.equal(manager.updatePlayback('HOST01', { isPlaying: false, positionSec: 300 }, 3500, 'u_guest'), null);
  assert.equal(manager.seekPlayback('HOST01', 900, 4000, 'u_guest'), null);
  assert.equal(manager.changeMedia('HOST01', movieB, 4500, 'u_guest'), null);

  const snap = manager.getRoomSnapshot('HOST01', 4500);
  assert.equal(snap?.media?.id, 'm1');
  assert.equal(snap?.playback.isPlaying, true);
  assert.ok((snap?.playback.positionSec || 0) >= 301 && (snap?.playback.positionSec || 0) < 305);

  // After host handoff, new host immediately gains control and old host loses it
  manager.transferHost('HOST01', 'u_guest', 5000);
  assert.equal(manager.changeMedia('HOST01', movieB, 5200, 'u_host'), null);
  assert.ok(manager.changeMedia('HOST01', movieB, 5300, 'u_guest'));

  // Non-host mirror failover cannot overwrite room mirror for everyone, while host can
  assert.equal(manager.updateMirror('HOST01', 2, true, 5400, 'u_host'), null);
  const hostMirror = manager.updateMirror('HOST01', 1, true, 5500, 'u_guest');
  assert.equal(hostMirror?.sourceIndex, 1);
  assert.equal(hostMirror?.useProxy, true);
});
