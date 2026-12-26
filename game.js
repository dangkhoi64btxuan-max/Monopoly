const PLAYER_COLORS = ['#ef4444', '#2563eb', '#16a34a', '#d97706'];
const START_MONEY = 1500;
const PASS_START = 200;
const BAIL_COST = 50;

let state = {
  players: [],       // { id, peerId, name, isBot, color, money, pos, inJail, jailTurns, jailCards, bankrupt }
  owners: {},        // tileId -> playerId
  houses: {},        // tileId -> 0..5 (5 = hotel)
  mortgaged: {},     // tileId -> boolean
  currentIdx: 0,
  hasRolled: false,
  doublesCount: 0,
  lastDice: [1, 1],
  actionHtml: 'Chào mừng đến với Cờ Tỉ Phú Quốc Tế!',
  logs: [],
  auction: null,     // { tileId, highestBid, highestBidder, activeIds, turnIdx }
  tradeOffer: null,  // { fromId, toId, giveCash, getCash, giveProps, getProps }
  gameOver: false,
  winnerId: null
};

const el = (id) => document.getElementById(id);

// 40-tile 11x11 perimeter coordinates (clockwise from bottom-right GO = 0)
function gridCoords(index) {
  if (index <= 10) return { row: 11, col: 11 - index };
  if (index <= 20) return { row: 11 - (index - 10), col: 1 };
  if (index <= 30) return { row: 1, col: 1 + (index - 20) };
  return { row: 1 + (index - 30), col: 11 };
}

function isMyTurn() {
  const p = currentPlayer();
  if (!p || p.bankrupt || state.gameOver) return false;
  if (net.mode === 'offline') return !p.isBot;
  return !p.isBot && p.peerId === net.myPeerId;
}

function canControlPlayer(playerId) {
  const p = state.players[playerId];
  if (!p || p.bankrupt) return false;
  if (net.mode === 'offline') return !p.isBot;
  return !p.isBot && p.peerId === net.myPeerId;
}

function myPlayerId() {
  if (net.mode === 'offline') return currentPlayer()?.id ?? 0;
  const found = state.players.find((p) => p.peerId === net.myPeerId);
  return found ? found.id : -1;
}

function currentPlayer() {
  return state.players[state.currentIdx];
}

function addLog(msg) {
  state.logs.unshift(msg);
  if (state.logs.length > 40) state.logs.pop();
}

function ownsFullGroup(playerId, group) {
  if (!group) return false;
  return TILES.filter((t) => t.group === group).every((t) => state.owners[t.id] === playerId);
}

function groupHasMortgaged(group) {
  return TILES.filter((t) => t.group === group).some((t) => state.mortgaged[t.id]);
}

function canBuildOnTile(playerId, tile) {
  if (tile.type !== 'prop' || state.owners[tile.id] !== playerId) return false;
  if (!ownsFullGroup(playerId, tile.group) || groupHasMortgaged(tile.group)) return false;
  const h = state.houses[tile.id] || 0;
  if (h >= 5 || state.players[playerId].money < tile.houseCost) return false;
  // International even-building rule
  const minH = Math.min(...TILES.filter((t) => t.group === tile.group).map((t) => state.houses[t.id] || 0));
  return h === minH;
}

function canSellHouseOnTile(playerId, tile) {
  if (tile.type !== 'prop' || state.owners[tile.id] !== playerId) return false;
  const h = state.houses[tile.id] || 0;
  if (h <= 0) return false;
  const maxH = Math.max(...TILES.filter((t) => t.group === tile.group).map((t) => state.houses[t.id] || 0));
  return h === maxH;
}

function calcRent(tile, diceSum) {
  if (state.mortgaged[tile.id]) return 0;
  const ownerId = state.owners[tile.id];
  if (tile.type === 'rail') {
    const count = TILES.filter((t) => t.type === 'rail' && state.owners[t.id] === ownerId && !state.mortgaged[t.id]).length;
    return 25 * Math.pow(2, count - 1);
  }
  if (tile.type === 'util') {
    const count = TILES.filter((t) => t.type === 'util' && state.owners[t.id] === ownerId && !state.mortgaged[t.id]).length;
    return diceSum * (count >= 2 ? 10 : 4);
  }
  const h = state.houses[tile.id] || 0;
  if (h === 0 && ownsFullGroup(ownerId, tile.group)) return tile.rents[0] * 2;
  return tile.rents[h];
}

// --- Lobby & Setup ---
function renderOfflineInputs() {
  const count = Number(el('offline-count').value);
  const box = el('offline-players');
  box.innerHTML = '';
  for (let i = 0; i < count; i++) {
    const row = document.createElement('div');
    row.className = 'player-input-row';
    row.innerHTML = `
      <span class="swatch" style="background:${PLAYER_COLORS[i]}"></span>
      <input type="text" id="off-name-${i}" value="${i === 0 ? 'Bạn' : `Bot ${i}`}" maxlength="16" />
      <select id="off-type-${i}">
        <option value="human" ${i === 0 ? 'selected' : ''}>Người</option>
        <option value="bot" ${i > 0 ? 'selected' : ''}>Máy (Bot)</option>
      </select>
    `;
    box.appendChild(row);
  }
}

function startNewGame(playerDefs) {
  state = {
    players: playerDefs.map((d, idx) => ({
      id: idx,
      peerId: d.peerId || null,
      name: d.name,
      isBot: !!d.isBot,
      color: PLAYER_COLORS[idx],
      money: START_MONEY,
      pos: 0,
      inJail: false,
      jailTurns: 0,
      jailCards: 0,
      bankrupt: false
    })),
    owners: {},
    houses: {},
    mortgaged: {},
    currentIdx: 0,
    hasRolled: false,
    doublesCount: 0,
    lastDice: [1, 1],
    actionHtml: `Bắt đầu ván đấu! Đến lượt <strong>${playerDefs[0].name}</strong>.`,
    logs: ['Ván Cờ Tỉ Phú Quốc Tế 40 ô bắt đầu! Mỗi người có $1500.'],
    auction: null,
    tradeOffer: null,
    gameOver: false,
    winnerId: null
  };
  el('lobby-modal').classList.add('hidden');
  syncAndRender();
  maybeRunBot();
}

function syncAndRender() {
  if (net.mode === 'host') {
    net.broadcast({ type: 'STATE', state });
  }
  renderAll();
}

// --- Dispatch (Host-authoritative in Online mode) ---
function dispatch(action) {
  if (net.mode === 'client') {
    net.sendAction(action);
    return;
  }
  handleAction(action, net.myPeerId);
}

function handleAction(action, senderPeerId) {
  const cur = currentPlayer();
  if (state.gameOver && action.type !== 'RESET') return;

  // Validate turn ownership for online actions
  if (net.mode === 'host' && senderPeerId) {
    if (action.type === 'AUCTION_BID' || action.type === 'AUCTION_PASS') {
      const a = state.auction;
      if (!a || state.players[a.activeIds[a.turnIdx]].peerId !== senderPeerId) return;
    } else if (action.type === 'TRADE_RESPOND') {
      if (!state.tradeOffer || state.players[state.tradeOffer.toId].peerId !== senderPeerId) return;
    } else if (action.type === 'TRADE_OFFER') {
      if (state.players[action.fromId]?.peerId !== senderPeerId) return;
    } else if (['BUILD', 'SELL_HOUSE', 'MORTGAGE', 'UNMORTGAGE'].includes(action.type)) {
      const ownerId = state.owners[action.tileId];
      if (state.players[ownerId]?.peerId !== senderPeerId) return;
    } else if (cur && cur.peerId !== senderPeerId && !cur.isBot) {
      return;
    }
  }

  switch (action.type) {
    case 'ROLL': doRoll(); break;
    case 'BUY': doBuy(); break;
    case 'START_AUCTION': doStartAuction(); break;
    case 'AUCTION_BID': doAuctionBid(action.amount); break;
    case 'AUCTION_PASS': doAuctionPass(); break;
    case 'BAIL': doBail(); break;
    case 'USE_JAIL_CARD': doUseJailCard(); break;
    case 'BUILD': doBuild(action.tileId); break;
    case 'SELL_HOUSE': doSellHouse(action.tileId); break;
    case 'MORTGAGE': doMortgage(action.tileId); break;
    case 'UNMORTGAGE': doUnmortgage(action.tileId); break;
    case 'TRADE_OFFER': doTradeOffer(action.offer); break;
    case 'TRADE_RESPOND': doTradeRespond(action.accept); break;
    case 'END_TURN': doEndTurn(); break;
    case 'BANKRUPT': declareBankrupt(cur, null); break;
  }
}

// --- Core Rules ---
function doRoll() {
  const p = currentPlayer();
  if (state.hasRolled || state.auction) return;

  const d1 = Math.floor(Math.random() * 6) + 1;
  const d2 = Math.floor(Math.random() * 6) + 1;
  state.lastDice = [d1, d2];
  const isDouble = d1 === d2;

  if (p.inJail) {
    if (isDouble) {
      p.inJail = false;
      p.jailTurns = 0;
      addLog(`${p.name} tung đôi (${d1}-${d2}) và được ra tù!`);
    } else {
      p.jailTurns += 1;
      if (p.jailTurns >= 3) {
        p.money -= BAIL_COST;
        p.inJail = false;
        p.jailTurns = 0;
        addLog(`${p.name} hết 3 lượt tù, trả $${BAIL_COST} để ra tù.`);
      } else {
        state.hasRolled = true;
        state.actionHtml = `${p.name} tung ${d1}+${d2}, chưa ra được tù (lượt ${p.jailTurns}/3).`;
        addLog(`${p.name} vẫn ở trong tù.`);
        syncAndRender();
        maybeRunBot();
        return;
      }
    }
  }

  if (isDouble) {
    state.doublesCount += 1;
    if (state.doublesCount >= 3) {
      sendToJail(p, 'Tung đôi 3 lần liên tiếp');
      return;
    }
  } else {
    state.doublesCount = 0;
  }

  movePlayer(p, d1 + d2, isDouble);
}

function movePlayer(p, steps, isDouble) {
  const oldPos = p.pos;
  p.pos = (p.pos + steps + 40) % 40;
  if (steps > 0 && p.pos < oldPos) {
    p.money += PASS_START;
    addLog(`${p.name} đi qua BẮT ĐẦU, nhận +$${PASS_START}.`);
  }
  state.hasRolled = !isDouble;
  resolveLanding(p, state.lastDice[0] + state.lastDice[1], isDouble);
}

function sendToJail(p, reason) {
  p.pos = 10;
  p.inJail = true;
  p.jailTurns = 0;
  state.hasRolled = true;
  state.doublesCount = 0;
  state.actionHtml = `⛓️ ${p.name} phải vào tù! (${reason})`;
  addLog(`${p.name} vào tù: ${reason}`);
  syncAndRender();
  maybeRunBot();
}

function resolveLanding(p, diceSum, isDouble) {
  const tile = TILES[p.pos];
  let html = `${p.name} tung ${state.lastDice[0]}+${state.lastDice[1]}${isDouble ? ' (Đôi!)' : ''} → <strong>${tile.name}</strong>.`;

  if (tile.type === 'gotojail') {
    sendToJail(p, 'Vào ô VÀO TÙ');
    return;
  }

  if (tile.type === 'tax') {
    p.money -= tile.amount;
    html += ` Nộp thuế -$${tile.amount}.`;
    addLog(`${p.name} nộp thuế $${tile.amount} tại ${tile.name}.`);
  } else if (tile.type === 'chance' || tile.type === 'chest') {
    const deck = tile.type === 'chance' ? CHANCE_CARDS : CHEST_CARDS;
    const card = deck[Math.floor(Math.random() * deck.length)];
    html += `<br/>🃏 <em>${card.text}</em>`;
    addLog(`${p.name} rút thẻ: ${card.text}`);

    if (card.money) p.money += card.money;
    if (card.jailCard) p.jailCards += 1;
    if (card.jail) {
      sendToJail(p, card.text);
      return;
    }
    if (card.moveTo !== undefined) {
      if (card.moveTo < p.pos) {
        p.money += PASS_START;
        addLog(`${p.name} qua BẮT ĐẦU nhận +$${PASS_START}.`);
      }
      p.pos = card.moveTo;
      state.actionHtml = html;
      resolveLanding(p, diceSum, isDouble);
      return;
    }
    if (card.moveRel) {
      p.pos = (p.pos + card.moveRel + 40) % 40;
      state.actionHtml = html;
      resolveLanding(p, diceSum, isDouble);
      return;
    }
    if (card.nearestRail) {
      const rails = [5, 15, 25, 35];
      const next = rails.find((r) => r > p.pos) ?? rails[0];
      if (next < p.pos) p.money += PASS_START;
      p.pos = next;
      state.actionHtml = html;
      resolveLanding(p, diceSum, isDouble);
      return;
    }
    if (card.repairs) {
      let cost = 0;
      Object.keys(state.houses).forEach((tid) => {
        if (state.owners[tid] === p.id) {
          const h = state.houses[tid];
          cost += h === 5 ? card.repairs[1] : h * card.repairs[0];
        }
      });
      p.money -= cost;
      html += ` (Chi phí sửa: -$${cost})`;
    }
    if (card.payEach) {
      state.players.forEach((other) => {
        if (!other.bankrupt && other.id !== p.id) {
          p.money -= card.payEach;
          other.money += card.payEach;
        }
      });
    }
    if (card.collectEach) {
      state.players.forEach((other) => {
        if (!other.bankrupt && other.id !== p.id) {
          other.money -= card.collectEach;
          p.money += card.collectEach;
        }
      });
    }
  } else if (['prop', 'rail', 'util'].includes(tile.type)) {
    const ownerId = state.owners[tile.id];
    if (ownerId === undefined) {
      html += ` Đất trống (Giá $${tile.price}). Mua hoặc Đấu giá!`;
    } else if (ownerId !== p.id) {
      const rent = calcRent(tile, diceSum);
      const owner = state.players[ownerId];
      if (rent > 0) {
        p.money -= rent;
        owner.money += rent;
        html += ` Trả tiền thuê <strong>$${rent}</strong> cho ${owner.name}.`;
        addLog(`${p.name} trả $${rent} tiền thuê cho ${owner.name} tại ${tile.name}.`);
      } else {
        html += ` Đất đang thế chấp ($0 tiền thuê).`;
      }
    } else {
      html += ' Đất của bạn.';
    }
  }

  state.actionHtml = html;
  if (p.money < 0 && p.isBot) {
    autoRecoverOrBankrupt(p);
  }
  syncAndRender();
  maybeRunBot();
}

function doBuy() {
  const p = currentPlayer();
  const tile = TILES[p.pos];
  if (!['prop', 'rail', 'util'].includes(tile.type)) return;
  if (state.owners[tile.id] !== undefined || p.money < tile.price) return;
  p.money -= tile.price;
  state.owners[tile.id] = p.id;
  addLog(`${p.name} mua ${tile.name} giá $${tile.price}.`);
  state.actionHtml = `✅ ${p.name} đã sở hữu <strong>${tile.name}</strong>!`;
  syncAndRender();
}

function doStartAuction() {
  const p = currentPlayer();
  const tile = TILES[p.pos];
  if (!['prop', 'rail', 'util'].includes(tile.type) || state.owners[tile.id] !== undefined) return;
  const activeIds = state.players.filter((pl) => !pl.bankrupt).map((pl) => pl.id);
  state.auction = {
    tileId: tile.id,
    highestBid: 10,
    highestBidder: null,
    activeIds,
    turnIdx: 0
  };
  addLog(`Mở đấu giá ${tile.name} (khởi điểm $10).`);
  syncAndRender();
  maybeBotAuction();
}

function doAuctionBid(inc) {
  const a = state.auction;
  if (!a) return;
  const bidderId = a.activeIds[a.turnIdx];
  const bidder = state.players[bidderId];
  const nextBid = a.highestBidder === null ? a.highestBid : a.highestBid + inc;
  if (bidder.money < nextBid) return;
  a.highestBid = nextBid;
  a.highestBidder = bidderId;
  a.turnIdx = (a.turnIdx + 1) % a.activeIds.length;
  if (a.activeIds.length === 1) {
    finishAuction();
    return;
  }
  syncAndRender();
  maybeBotAuction();
}

function doAuctionPass() {
  const a = state.auction;
  if (!a) return;
  a.activeIds.splice(a.turnIdx, 1);
  if (a.activeIds.length === 0 || (a.activeIds.length === 1 && a.highestBidder === a.activeIds[0])) {
    finishAuction();
    return;
  }
  a.turnIdx = a.turnIdx % a.activeIds.length;
  syncAndRender();
  maybeBotAuction();
}

function finishAuction() {
  const a = state.auction;
  const tile = TILES[a.tileId];
  if (a.highestBidder !== null) {
    const winner = state.players[a.highestBidder];
    winner.money -= a.highestBid;
    state.owners[tile.id] = winner.id;
    addLog(`🔨 ${winner.name} thắng đấu giá ${tile.name} với giá $${a.highestBid}!`);
    state.actionHtml = `🔨 ${winner.name} thắng đấu giá <strong>${tile.name}</strong> ($${a.highestBid}).`;
  } else {
    addLog(`Không ai mua ${tile.name} trong phiên đấu giá.`);
  }
  state.auction = null;
  syncAndRender();
  maybeRunBot();
}

function doBail() {
  const p = currentPlayer();
  if (!p.inJail || p.money < BAIL_COST) return;
  p.money -= BAIL_COST;
  p.inJail = false;
  p.jailTurns = 0;
  addLog(`${p.name} nộp $${BAIL_COST} ra tù.`);
  state.actionHtml = `🔓 ${p.name} đã ra tù! Hãy tung xúc xắc.`;
  syncAndRender();
}

function doUseJailCard() {
  const p = currentPlayer();
  if (!p.inJail || p.jailCards <= 0) return;
  p.jailCards -= 1;
  p.inJail = false;
  p.jailTurns = 0;
  addLog(`${p.name} dùng Thẻ Ra Tù Miễn Phí.`);
  state.actionHtml = `🎫 ${p.name} đã dùng thẻ ra tù! Hãy tung xúc xắc.`;
  syncAndRender();
}

function doBuild(tileId) {
  const tile = TILES[tileId];
  const ownerId = state.owners[tileId];
  if (ownerId === undefined || !canBuildOnTile(ownerId, tile)) return;
  state.players[ownerId].money -= tile.houseCost;
  state.houses[tileId] = (state.houses[tileId] || 0) + 1;
  addLog(`${state.players[ownerId].name} xây nhà cấp ${state.houses[tileId]} tại ${tile.name}.`);
  syncAndRender();
}

function doSellHouse(tileId) {
  const tile = TILES[tileId];
  const ownerId = state.owners[tileId];
  if (ownerId === undefined || !canSellHouseOnTile(ownerId, tile)) return;
  state.houses[tileId] -= 1;
  const refund = Math.floor(tile.houseCost / 2);
  state.players[ownerId].money += refund;
  addLog(`${state.players[ownerId].name} bán 1 nhà tại ${tile.name} (+$${refund}).`);
  syncAndRender();
}

function doMortgage(tileId) {
  const tile = TILES[tileId];
  const ownerId = state.owners[tileId];
  if (ownerId === undefined || state.mortgaged[tileId] || (state.houses[tileId] || 0) > 0) return;
  const val = Math.floor(tile.price / 2);
  state.mortgaged[tileId] = true;
  state.players[ownerId].money += val;
  addLog(`${state.players[ownerId].name} thế chấp ${tile.name} (+$${val}).`);
  syncAndRender();
}

function doUnmortgage(tileId) {
  const tile = TILES[tileId];
  const ownerId = state.owners[tileId];
  if (ownerId === undefined || !state.mortgaged[tileId]) return;
  const cost = Math.ceil(tile.price * 0.55);
  if (state.players[ownerId].money < cost) return;
  state.players[ownerId].money -= cost;
  delete state.mortgaged[tileId];
  addLog(`${state.players[ownerId].name} chuộc lại ${tile.name} (-$${cost}).`);
  syncAndRender();
}

function doTradeOffer(offer) {
  const target = state.players[offer.toId];
  if (!target || target.bankrupt) return;
  if (target.isBot) {
    // Simple bot evaluation: accept if cash+prop value received >= given
    const val = (cash, props) => cash + props.reduce((s, id) => s + TILES[id].price, 0);
    const accept = val(offer.giveCash, offer.giveProps) >= val(offer.getCash, offer.getProps);
    state.tradeOffer = offer;
    doTradeRespond(accept);
    return;
  }
  state.tradeOffer = offer;
  syncAndRender();
}

function doTradeRespond(accept) {
  const o = state.tradeOffer;
  if (!o) return;
  const from = state.players[o.fromId];
  const to = state.players[o.toId];
  if (accept && from.money >= o.giveCash && to.money >= o.getCash) {
    from.money = from.money - o.giveCash + o.getCash;
    to.money = to.money - o.getCash + o.giveCash;
    o.giveProps.forEach((id) => { state.owners[id] = to.id; });
    o.getProps.forEach((id) => { state.owners[id] = from.id; });
    addLog(`🤝 ${from.name} và ${to.name} đã giao dịch thành công!`);
  } else {
    addLog(`❌ ${to.name} đã từ chối đề nghị giao dịch của ${from.name}.`);
  }
  state.tradeOffer = null;
  syncAndRender();
}

function declareBankrupt(p) {
  p.bankrupt = true;
  Object.keys(state.owners).forEach((tid) => {
    if (state.owners[tid] === p.id) {
      delete state.owners[tid];
      delete state.houses[tid];
      delete state.mortgaged[tid];
    }
  });
  addLog(`💥 ${p.name} đã phá sản!`);

  const alive = state.players.filter((pl) => !pl.bankrupt);
  if (alive.length === 1) {
    state.gameOver = true;
    state.winnerId = alive[0].id;
    state.actionHtml = `🏆 ${alive[0].name} chiến thắng!`;
  } else {
    doEndTurn();
    return;
  }
  syncAndRender();
}

function autoRecoverOrBankrupt(p) {
  // Bot sells houses / mortgages until money >= 0 or bankrupt
  for (const tid of Object.keys(state.owners)) {
    if (p.money >= 0) break;
    if (state.owners[tid] === p.id && !state.mortgaged[tid] && (state.houses[tid] || 0) === 0) {
      doMortgage(Number(tid));
    }
  }
  if (p.money < 0) declareBankrupt(p);
}

function doEndTurn() {
  if (state.gameOver || state.auction) return;
  const cur = currentPlayer();
  if (cur.money < 0) {
    declareBankrupt(cur);
    return;
  }
  state.hasRolled = false;
  state.doublesCount = 0;

  let guard = 0;
  do {
    state.currentIdx = (state.currentIdx + 1) % state.players.length;
    guard++;
  } while (currentPlayer().bankrupt && guard <= state.players.length);

  state.actionHtml = `Đến lượt của <strong>${currentPlayer().name}</strong>.`;
  syncAndRender();
  maybeRunBot();
}

// --- Bot AI (runs on Host / Offline) ---
function maybeRunBot() {
  if (net.mode === 'client' || state.gameOver || state.auction) return;
  const p = currentPlayer();
  if (!p || !p.isBot) return;

  if (!state.hasRolled) {
    if (p.inJail && p.jailCards > 0) {
      setTimeout(() => { doUseJailCard(); setTimeout(doRoll, 500); }, 600);
    } else if (p.inJail && p.money >= BAIL_COST + 150) {
      setTimeout(() => { doBail(); setTimeout(doRoll, 500); }, 600);
    } else {
      setTimeout(doRoll, 650);
    }
    return;
  }

  setTimeout(() => {
    if (p.bankrupt || state.gameOver || state.auction) return;
    const tile = TILES[p.pos];
    if (['prop', 'rail', 'util'].includes(tile.type) && state.owners[tile.id] === undefined) {
      if (p.money >= tile.price + 100) doBuy();
      else { doStartAuction(); return; }
    }
    TILES.forEach((t) => {
      if (canBuildOnTile(p.id, t) && p.money >= t.houseCost + 180) doBuild(t.id);
    });
    doEndTurn();
  }, 700);
}

function maybeBotAuction() {
  if (net.mode === 'client' || !state.auction) return;
  const a = state.auction;
  const bidder = state.players[a.activeIds[a.turnIdx]];
  if (!bidder.isBot) return;
  const tile = TILES[a.tileId];
  setTimeout(() => {
    if (!state.auction) return;
    if (a.highestBid + 10 <= tile.price * 0.9 && bidder.money >= a.highestBid + 10) {
      doAuctionBid(10);
    } else {
      doAuctionPass();
    }
  }, 550);
}

// --- Rendering ---
function renderAll() {
  renderBoard();
  renderPlayers();
  renderLogs();
  renderCenter();
  renderModals();
}

function renderBoard() {
  const board = el('board');
  board.querySelectorAll('.tile').forEach((n) => n.remove());

  TILES.forEach((tile) => {
    const div = document.createElement('div');
    const isCorner = ['start', 'jail', 'free', 'gotojail'].includes(tile.type);
    const isSpecial = ['chance', 'chest', 'tax', 'rail', 'util'].includes(tile.type);
    div.className = `tile ${isCorner ? 'corner' : ''} ${isSpecial ? 'special' : ''} ${state.mortgaged[tile.id] ? 'mortgaged' : ''}`;
    const { row, col } = gridCoords(tile.id);
    div.style.gridRow = row;
    div.style.gridColumn = col;

    const h = state.houses[tile.id] || 0;
    const houseBadge = h === 5 ? '🏨' : h > 0 ? '🏠'.repeat(h) : '';
    const bar = tile.color ? `<div class="tile-bar" style="background:${tile.color}">${houseBadge}</div>` : '';
    const price = tile.price ? `<div class="tile-price">$${tile.price}</div>` : '';
    const ownerId = state.owners[tile.id];
    const dot = ownerId !== undefined ? `<span class="owner-dot" style="background:${state.players[ownerId].color}"></span>` : '';

    const tokens = state.players
      .filter((p) => !p.bankrupt && p.pos === tile.id)
      .map((p) => `<span class="token" style="background:${p.color}" title="${p.name}">${p.name[0]}</span>`)
      .join('');

    div.innerHTML = `${bar}<div class="tile-name">${tile.name}</div><div class="tokens">${tokens}</div>${price}${dot}`;
    div.onclick = () => showDeedModal(tile);
    board.appendChild(div);
  });
}

function renderPlayers() {
  const panel = el('players-panel');
  panel.innerHTML = '';
  state.players.forEach((p, idx) => {
    const count = Object.values(state.owners).filter((o) => o === p.id).length;
    const card = document.createElement('div');
    card.className = `player-card ${idx === state.currentIdx ? 'active' : ''} ${p.bankrupt ? 'bankrupt' : ''}`;
    card.style.borderLeftColor = p.color;
    card.innerHTML = `
      <div class="player-top">
        <span>${p.name} ${p.isBot ? '🤖' : ''} ${p.inJail ? '⛓️' : ''} ${p.jailCards ? `🎫x${p.jailCards}` : ''}</span>
        <span>$${p.money}</span>
      </div>
      <div class="player-meta">${TILES[p.pos]?.name || ''} · Đất: ${count}</div>
    `;
    panel.appendChild(card);
  });
}

function renderLogs() {
  el('game-log').innerHTML = state.logs.map((m) => `<li>${m}</li>`).join('');
}

function renderCenter() {
  const p = currentPlayer();
  el('die-1').textContent = state.lastDice[0];
  el('die-2').textContent = state.lastDice[1];
  el('action-card').innerHTML = state.actionHtml;

  const badge = el('net-badge');
  if (net.mode === 'offline') {
    badge.textContent = 'Offline';
    badge.className = 'net-badge';
  } else {
    badge.textContent = `Online · ${net.roomCode}`;
    badge.className = 'net-badge online';
  }

  if (!p) return;
  el('turn-banner').textContent = `Lượt: ${p.name}${p.isBot ? ' (Bot)' : ''}`;
  el('turn-banner').style.borderBottom = `3px solid ${p.color}`;

  const mine = isMyTurn();
  const tile = TILES[p.pos];
  const unownedBuyable = ['prop', 'rail', 'util'].includes(tile.type) && state.owners[tile.id] === undefined;

  el('roll-btn').classList.toggle('hidden', !mine || state.hasRolled || !!state.auction);
  el('buy-btn').classList.toggle('hidden', !mine || !state.hasRolled || !unownedBuyable || p.money < tile.price || !!state.auction);
  if (unownedBuyable) el('buy-btn').textContent = `🏠 Mua ${tile.name} ($${tile.price})`;
  el('auction-btn').classList.toggle('hidden', !mine || !state.hasRolled || !unownedBuyable || !!state.auction);
  el('bail-btn').classList.toggle('hidden', !mine || !p.inJail || state.hasRolled || p.money < BAIL_COST);
  el('jail-card-btn').classList.toggle('hidden', !mine || !p.inJail || state.hasRolled || p.jailCards <= 0);
  el('end-turn-btn').classList.toggle('hidden', !mine || !state.hasRolled || p.money < 0 || !!state.auction);
  el('bankrupt-btn').classList.toggle('hidden', !mine || p.money >= 0);
}

function renderModals() {
  // Auction modal
  if (state.auction) {
    const a = state.auction;
    const tile = TILES[a.tileId];
    const turnId = a.activeIds[a.turnIdx];
    const bidder = state.players[turnId];
    el('auction-tile-name').textContent = tile.name;
    el('auction-info').textContent = `Giá niêm yết: $${tile.price}`;
    el('auction-price').textContent = `$${a.highestBid}`;
    el('auction-leader').textContent = a.highestBidder !== null ? state.players[a.highestBidder].name : 'Chưa có';
    el('auction-turn').textContent = bidder.name;

    const myBidTurn = canControlPlayer(turnId);
    el('auction-controls').classList.toggle('hidden', !myBidTurn);
    el('auction-modal').classList.remove('hidden');
  } else {
    el('auction-modal').classList.add('hidden');
  }

  // Incoming Trade Offer
  if (state.tradeOffer && canControlPlayer(state.tradeOffer.toId)) {
    const o = state.tradeOffer;
    const from = state.players[o.fromId];
    const giveNames = o.giveProps.map((id) => TILES[id].name).join(', ') || 'Không có';
    const getNames = o.getProps.map((id) => TILES[id].name).join(', ') || 'Không có';
    el('trade-offer-summary').innerHTML = `
      <strong>${from.name}</strong> đề nghị:<br/>
      Bạn nhận: <strong>$${o.giveCash}</strong> + [${giveNames}]<br/>
      Bạn đưa: <strong>$${o.getCash}</strong> + [${getNames}]
    `;
    el('trade-offer-modal').classList.remove('hidden');
  } else {
    el('trade-offer-modal').classList.add('hidden');
  }

  // Winner
  if (state.gameOver && state.winnerId !== null) {
    const w = state.players[state.winnerId];
    el('winner-text').textContent = `🎉 ${w.name} trở thành Tỉ Phú duy nhất với $${w.money}!`;
    el('winner-modal').classList.remove('hidden');
  }
}

function showDeedModal(tile) {
  if (!['prop', 'rail', 'util'].includes(tile.type)) return;
  el('deed-header').textContent = tile.name;
  el('deed-header').style.background = tile.color || '#334155';
  let rows = `<div class="deed-row"><span>Giá mua:</span><strong>$${tile.price}</strong></div>`;
  rows += `<div class="deed-row"><span>Giá thế chấp (50%):</span><span>$${Math.floor(tile.price / 2)}</span></div>`;
  if (tile.type === 'prop') {
    ['Đất trống', '1 Nhà', '2 Nhà', '3 Nhà', '4 Nhà', 'Khách sạn'].forEach((lbl, i) => {
      rows += `<div class="deed-row"><span>${lbl}:</span><span>$${tile.rents[i]}</span></div>`;
    });
    rows += `<div class="deed-row"><span>Giá xây 1 nhà:</span><span>$${tile.houseCost}</span></div>`;
  } else if (tile.type === 'rail') {
    rows += `<div class="deed-row"><span>1 / 2 / 3 / 4 Ga:</span><span>$25 / $50 / $100 / $200</span></div>`;
  } else {
    rows += `<div class="deed-row"><span>1 / 2 Công ty:</span><span>4x / 10x xúc xắc</span></div>`;
  }
  el('deed-body').innerHTML = rows;
  el('deed-modal').classList.remove('hidden');
}

function openManageModal() {
  const pid = myPlayerId();
  if (pid < 0) return;
  const list = el('manage-list');
  list.innerHTML = '';
  const owned = TILES.filter((t) => state.owners[t.id] === pid);
  if (owned.length === 0) {
    list.innerHTML = '<p class="muted">Bạn chưa sở hữu bất động sản nào.</p>';
  }
  owned.forEach((t) => {
    const h = state.houses[t.id] || 0;
    const isM = !!state.mortgaged[t.id];
    const item = document.createElement('div');
    item.className = 'manage-item';
    item.innerHTML = `
      <div>
        <strong style="color:${t.color || '#0f172a'}">${t.name}</strong>
        <div class="muted">${isM ? 'Đang thế chấp' : h === 5 ? 'Khách sạn 🏨' : h > 0 ? `${h} nhà 🏠` : 'Đất trống'}</div>
      </div>
      <div class="controls"></div>
    `;
    const btns = item.querySelector('.controls');
    if (canBuildOnTile(pid, t)) {
      const b = document.createElement('button');
      b.className = 'btn btn-sm btn-success';
      b.textContent = `+Nhà ($${t.houseCost})`;
      b.onclick = () => { dispatch({ type: 'BUILD', tileId: t.id }); openManageModal(); };
      btns.appendChild(b);
    }
    if (canSellHouseOnTile(pid, t)) {
      const b = document.createElement('button');
      b.className = 'btn btn-sm btn-warning';
      b.textContent = `-Nhà (+$${Math.floor(t.houseCost / 2)})`;
      b.onclick = () => { dispatch({ type: 'SELL_HOUSE', tileId: t.id }); openManageModal(); };
      btns.appendChild(b);
    }
    if (!isM && h === 0) {
      const b = document.createElement('button');
      b.className = 'btn btn-sm btn-secondary';
      b.textContent = `Thế chấp (+$${Math.floor(t.price / 2)})`;
      b.onclick = () => { dispatch({ type: 'MORTGAGE', tileId: t.id }); openManageModal(); };
      btns.appendChild(b);
    }
    if (isM && state.players[pid].money >= Math.ceil(t.price * 0.55)) {
      const b = document.createElement('button');
      b.className = 'btn btn-sm btn-primary';
      b.textContent = `Chuộc ($${Math.ceil(t.price * 0.55)})`;
      b.onclick = () => { dispatch({ type: 'UNMORTGAGE', tileId: t.id }); openManageModal(); };
      btns.appendChild(b);
    }
    list.appendChild(item);
  });
  el('manage-modal').classList.remove('hidden');
}

function openTradeModal() {
  const pid = myPlayerId();
  if (pid < 0 || state.players.length < 2) return;
  const targetSel = el('trade-target');
  targetSel.innerHTML = '';
  state.players.filter((p) => p.id !== pid && !p.bankrupt).forEach((p) => {
    const opt = document.createElement('option');
    opt.value = p.id;
    opt.textContent = p.name;
    targetSel.appendChild(opt);
  });
  if (targetSel.options.length === 0) return;

  const renderCheckboxes = () => {
    const tid = Number(targetSel.value);
    el('trade-give-props').innerHTML = TILES.filter((t) => state.owners[t.id] === pid && (state.houses[t.id] || 0) === 0)
      .map((t) => `<label><input type="checkbox" value="${t.id}" /> ${t.name}</label>`).join('') || '<span class="muted">Không có đất</span>';
    el('trade-get-props').innerHTML = TILES.filter((t) => state.owners[t.id] === tid && (state.houses[t.id] || 0) === 0)
      .map((t) => `<label><input type="checkbox" value="${t.id}" /> ${t.name}</label>`).join('') || '<span class="muted">Không có đất</span>';
  };

  targetSel.onchange = renderCheckboxes;
  renderCheckboxes();
  el('trade-modal').classList.remove('hidden');
}

// --- Lobby Tabs & Online Wiring ---
document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.onclick = () => {
    document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    document.querySelectorAll('.tab-panel').forEach((p) => p.classList.add('hidden'));
    el(`tab-${btn.dataset.tab}`).classList.remove('hidden');
  };
});

el('offline-count').addEventListener('change', renderOfflineInputs);
el('start-offline-btn').onclick = () => {
  net.cleanup();
  const count = Number(el('offline-count').value);
  const defs = [];
  for (let i = 0; i < count; i++) {
    defs.push({
      name: el(`off-name-${i}`).value.trim() || `Người ${i + 1}`,
      isBot: el(`off-type-${i}`).value === 'bot'
    });
  }
  startNewGame(defs);
};

function renderHostLobby(players, code) {
  el('host-room-code').textContent = code;
  el('host-room-box').classList.remove('hidden');
  el('host-lobby-list').classList.remove('hidden');
  el('host-start-area').classList.remove('hidden');
  el('host-lobby-list').innerHTML = players
    .map((p, i) => `<div class="manage-item"><span>${i + 1}. ${p.name} ${p.isBot ? '🤖' : ''}</span><span class="muted">${i === 0 ? 'Chủ phòng' : 'Đã vào'}</span></div>`)
    .join('');
}

el('create-room-btn').onclick = () => {
  const name = el('host-name').value.trim() || 'Chủ phòng';
  net.createHostRoom(
    name,
    renderHostLobby,
    (action, peerId) => handleAction(action, peerId),
    (err) => alert('Lỗi P2P: ' + (err.message || err.type))
  );
};

el('copy-code-btn').onclick = () => {
  navigator.clipboard?.writeText(el('host-room-code').textContent);
  el('copy-code-btn').textContent = '✅ Đã chép';
  setTimeout(() => { el('copy-code-btn').textContent = '📋 Sao chép'; }, 1500);
};

el('add-bot-online-btn').onclick = () => {
  if (net.lobbyPlayers.length >= 4) return;
  net.lobbyPlayers.push({ peerId: null, name: `Bot ${net.lobbyPlayers.length}`, isBot: true });
  net.broadcast({ type: 'LOBBY', players: net.lobbyPlayers });
  renderHostLobby(net.lobbyPlayers, net.roomCode);
};

el('start-online-btn').onclick = () => {
  if (net.lobbyPlayers.length < 2) {
    alert('Cần ít nhất 2 người chơi (hoặc thêm Bot) để bắt đầu!');
    return;
  }
  startNewGame(net.lobbyPlayers);
};

el('join-room-btn').onclick = () => {
  const name = el('join-name').value.trim() || 'Khách';
  const code = el('join-code').value.trim();
  if (!code) return;
  net.joinRoom(
    code,
    name,
    (msg) => { el('join-status').textContent = msg; },
    (players) => { el('join-status').textContent = `Trong phòng (${players.length}/4): ${players.map((p) => p.name).join(', ')}`; },
    (newState) => {
      state = newState;
      el('lobby-modal').classList.add('hidden');
      renderAll();
    }
  );
};

// --- Game Control Buttons ---
el('new-game-btn').onclick = () => el('lobby-modal').classList.remove('hidden');
el('play-again-btn').onclick = () => { el('winner-modal').classList.add('hidden'); el('lobby-modal').classList.remove('hidden'); };
el('roll-btn').onclick = () => dispatch({ type: 'ROLL' });
el('buy-btn').onclick = () => dispatch({ type: 'BUY' });
el('auction-btn').onclick = () => dispatch({ type: 'START_AUCTION' });
el('bail-btn').onclick = () => dispatch({ type: 'BAIL' });
el('jail-card-btn').onclick = () => dispatch({ type: 'USE_JAIL_CARD' });
el('end-turn-btn').onclick = () => dispatch({ type: 'END_TURN' });
el('bankrupt-btn').onclick = () => dispatch({ type: 'BANKRUPT' });

el('bid-10-btn').onclick = () => dispatch({ type: 'AUCTION_BID', amount: 10 });
el('bid-50-btn').onclick = () => dispatch({ type: 'AUCTION_BID', amount: 50 });
el('bid-pass-btn').onclick = () => dispatch({ type: 'AUCTION_PASS' });

el('close-deed-btn').onclick = () => el('deed-modal').classList.add('hidden');
el('open-manage-btn').onclick = openManageModal;
el('close-manage-btn').onclick = () => el('manage-modal').classList.add('hidden');
el('open-trade-btn').onclick = openTradeModal;
el('close-trade-btn').onclick = () => el('trade-modal').classList.add('hidden');

el('send-trade-btn').onclick = () => {
  const fromId = myPlayerId();
  const toId = Number(el('trade-target').value);
  const giveCash = Math.max(0, Number(el('trade-give-cash').value) || 0);
  const getCash = Math.max(0, Number(el('trade-get-cash').value) || 0);
  const giveProps = [...el('trade-give-props').querySelectorAll('input:checked')].map((c) => Number(c.value));
  const getProps = [...el('trade-get-props').querySelectorAll('input:checked')].map((c) => Number(c.value));
  el('trade-modal').classList.add('hidden');
  dispatch({ type: 'TRADE_OFFER', offer: { fromId, toId, giveCash, getCash, giveProps, getProps } });
};

el('accept-trade-btn').onclick = () => dispatch({ type: 'TRADE_RESPOND', accept: true });
el('decline-trade-btn').onclick = () => dispatch({ type: 'TRADE_RESPOND', accept: false });

renderOfflineInputs();
renderBoard();
