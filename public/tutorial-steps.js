// What the tutorial at /tutorial says, step by step.
//
// `view` names a recorded position in tutorial-game.js, where the learner is
// always the player at the bottom. test/tutorial.test.mjs checks that every
// move asked for here is legal and leads to the next step.
//
// Tiles in `tiles`: 1-9 with m characters, p dots, s bamboo; E S W N winds;
// R G P dragons; f1-f8 flowers. {a|b} is a for fingers, b for a mouse.
// Limits: title 32 characters, text 45 words (60 on a centred card), hint 12 words.
const TUTORIAL_STEPS = [
  /* ════════ Part 1: using the app ════════ */
  {
    id: 'welcome', part: 1, view: 'v01',
    title: 'Welcome',
    text: '<p>This is a practice hand. You play it yourself, one step at a time. Nothing is timed, and it takes about 10 minutes.</p><p>First the buttons, then the game. The goal in one line: collect tiles that go together until your whole hand fits, before anyone else does.</p>',
    next: 'Start',
  },
  {
    id: 'your-hand', part: 1, view: 'v01', target: '#me-row',
    title: 'Your tiles',
    text: 'These 16 tiles are yours, and only you can see them. The app keeps them in order for you, so tiles that might go together sit side by side.',
  },
  {
    id: 'players', part: 1, view: 'v01', target: ['#seat-left', '#seat-top', '#seat-right'],
    title: 'The other players',
    text: 'You play against three others. Computers have (Bot) in their name. Each box shows a player\'s score, how many tiles they hold, and any sets they have laid down.',
    do: { tap: '#seat-top' },
    hint: '{Tap|Click} Lin\'s box, across from you.',
    wrong: 'Try Lin, at the top of the table.',
  },
  {
    id: 'player-detail', part: 1, view: 'v01', panel: 'detail:2', target: '#detail-sheet .row',
    title: 'A closer look',
    text: 'This shows Lin\'s tiles full size: sets laid down (<b>melds</b>), flowers, and everything Lin has thrown away. {Tapping|Clicking} a pile of discards opens it too.',
    do: { tap: '#detail-sheet [data-close]' },
    hint: 'Press Close.',
    wrong: 'Press Close to go back to the table.',
  },
  {
    id: 'discards', part: 1, view: 'v01', target: '#felt',
    title: 'The discards',
    text: 'Tiles people throw away go here, each pile in front of its player. The gold ring marks the newest one. Watch it: only the newest tile can be taken.',
  },
  {
    id: 'whose-turn', part: 1, view: 'v01', target: '#seat-left',
    title: 'Whose turn it is',
    text: 'A gold border shows whose turn it is. Right now that\'s Jun, on your left. You come next, then Wen on your right, then Lin.',
  },
  {
    id: 'top-bar', part: 1, view: 'v01', target: '#chips',
    title: 'The top bar',
    text: '<b>Wall</b> is how many tiles are left to draw. <b>東風</b> means this is the East round. <b>Base</b> and <b>Tai</b> set what a win is worth. You\'ll see how at the end.',
  },
  {
    id: 'your-turn', part: 1, view: 'v03', play: [['v02', 1200]], target: ['@tile:54', '@tile:120'],
    title: 'Your turn',
    text: 'You draw automatically. Your new tile, the 5 Dots, sits a little apart. Now throw one away. The North Wind, 北, has no partner, so let it go. First lift it.',
    do: { tap: '@tile:120' },
    hint: '{Tap|Click} the North Wind, 北.',
    wrong: 'Look for the lit tile marked 北.',
  },
  {
    id: 'discard', part: 1, view: 'v03', target: '#status',
    title: 'Discard it',
    text: 'Nothing is thrown yet. The name of the lifted tile shows here. {Tap|Click} it again to put it back, or {tap|click} another to switch. When you\'re sure, press Discard.',
    do: { type: 'discard', tile: 120 },
    hint: 'Press Discard to throw the North Wind.',
    wrong: 'Lift the North Wind, 北, then press Discard.',
  },
  {
    id: 'someone-throws', part: 1, view: 'v05', play: [['v04', 1000]], target: '#status',
    title: 'Someone throws a tile',
    text: 'Wen threw a Green Dragon. Its name shows here. After every discard, people get a few seconds to take the tile, and a bar here counts down. The host picks how long: usually 4 seconds. Today there\'s no rush.',
  },
  {
    id: 'six-buttons', part: 1, view: 'v05', target: '#actions',
    title: 'The six buttons',
    text: '<b>Chi</b>, <b>Pung</b> and <b>Kong</b> take the tile for a set. <b>Hu</b> wins with it. <b>Pass</b> says no. All five light up every time, so it\'s up to you to spot a tile you can use.{| The small letters are shortcut keys.}',
  },
  {
    id: 'pass', part: 1, view: 'v05', target: '@tile:130',
    title: 'Nothing for you: Pass',
    text: 'You have no Green Dragons, so this one is no use to you. Press Pass. If you do nothing, your time runs out, and that counts as a pass too.',
    do: { type: 'pass' },
    hint: 'Press Pass.',
    wrong: 'You have no Green Dragons to match it. Press Pass.',
  },
  {
    id: 'pung', part: 1, view: 'v07', play: [['v06', 1000]], target: ['@tile:126', '@tile:124', '@tile:125'],
    title: 'Three the same: Pung',
    text: 'Lin threw a Red Dragon, and you hold two. Three of the same tile is a set called a <b>pung</b>. You can take the third from any player. Press Pung and watch it slide over.',
    do: { type: 'pung' },
    hint: 'Press Pung to take the Red Dragon.',
    wrong: 'You hold two Red Dragons. Press Pung to take the third.',
  },
  {
    id: 'after-pung', part: 1, view: 'v08', target: '#my-melds',
    title: 'Your first set',
    text: 'Your pung now lies face up where everyone can see it. Taking a tile replaces your draw, so finish your turn by throwing one away. The South Wind, 南, is on its own.',
    do: { type: 'discard', tile: 112 },
    hint: '{Tap|Click} the South Wind, 南, then press Discard.',
    wrong: 'Keep that one. The South Wind, 南, has no partner.',
  },
  {
    id: 'chi', part: 1, view: 'v14', play: [['v09', 600], ['v10', 1000], ['v11', 600], ['v12', 1000], ['v13', 600]],
    target: ['@tile:57', '@tile:48', '@tile:54', '@tile:60'],
    title: 'Three in a row: Chi',
    text: 'Jun threw a 6 Dots, and you hold 4, 5 and 7. Three numbers in a row in one suit make a set called a <b>chow</b>. Chi takes it, but only from the player on your left.',
    do: { type: 'hold' },
    hint: 'Press Chi to take the 6 Dots.',
    wrong: 'The 6 makes a run with your 4 and 5. Press Chi.',
  },
  {
    id: 'chi-choose', part: 1, view: 'v15', target: '#actions .choices',
    title: 'Pick your run',
    text: 'The 6 fits two ways, so the app asks which, and the clock stops while you choose. Take <b>4-5-6</b>. The other would split up your two 7s, and a pair is worth keeping. ✕ cancels.',
    do: { type: 'chow', start: 12 },
    hint: 'Press the run 4-5-6.',
    wrong: 'That would split your two 7s. Press 4-5-6.',
  },
  {
    id: 'after-chi', part: 1, view: 'v16', target: '@tile:36',
    title: 'Throw one away again',
    text: 'That\'s two sets on the table. Now throw the 1 Dots, the big circle. You have no 2 or 3 Dots, so it isn\'t part of anything.',
    do: { type: 'discard', tile: 36 },
    hint: '{Tap|Click} the 1 Dots, then press Discard.',
    wrong: 'Keep that one. Throw the 1 Dots, the big circle.',
  },
  {
    id: 'others-take', part: 1, view: 'v18', play: [['v17', 900]], target: '#seat-right',
    title: 'Others can take yours',
    text: 'Wen had two 1 Dots and took yours for a pung. When someone takes a tile, their call pops up and the tile slides over to their box. It happens to everyone, so don\'t let it worry you.',
  },
  {
    id: 'flower', part: 1, view: 'v24', play: [['v19', 1000], ['v20', 900], ['v21', 1000], ['v22', 600], ['v23', 1000]],
    target: ['#me-head .flowers', '#me-head .fl-count', '@tile:12'],
    title: 'You drew a flower',
    text: '<b>Flowers</b> aren\'t part of your hand. The app sets each one aside and draws you another tile. You drew Autumn, and the 4 Characters, 四, came in its place. Some flowers score a bonus.',
  },
  {
    id: 'menu', part: 1, view: 'v24', target: '#menu-btn',
    title: 'The menu',
    text: 'Everything else is in the menu. You can open it whenever you like, on your turn or not.',
    do: { tap: '#menu-btn' },
    hint: '{Tap|Click} ☰.',
    wrong: 'The menu is the ☰ button at the top right.',
  },
  {
    id: 'menu-table', part: 1, view: 'v24', panel: 'menu', target: '#m-table',
    title: 'Table settings',
    text: 'This sets the points, how long you get to take a tile (2 to 10 seconds), and how fast and how well the computers play. Everyone can look, but only the host, usually seat 1, can change it.',
  },
  {
    id: 'menu-links', part: 1, view: 'v24', panel: 'menu', target: ['#m-invite', '#m-move'],
    title: 'Two links',
    text: '<p><b>Copy invite link</b> is for friends. Whoever opens it can take over from a computer, even mid-game.</p><p><b>Move my seat</b> is only for you. It opens your seat on another phone or computer, so don\'t share it.</p>',
  },
  {
    id: 'menu-rules', part: 1, view: 'v24', panel: 'menu', target: ['#m-rules', '#m-sound'],
    title: 'Rules and sound',
    text: 'The full rules and every way to score are here when you need them. You can turn the sound on or off too. After a hand, the last result can be opened again from this menu.',
  },
  {
    id: 'menu-leave', part: 1, view: 'v24', panel: 'menu', target: ['#m-lobby', '#m-leave'],
    title: 'Stopping',
    text: '<b>End game</b> stops the game for everyone. <b>Leave my seat</b> gives your tiles and score to a computer, and closes the table for good if you\'re the last person. For a short break, use neither: just close the page.',
  },
  {
    id: 'coming-back', part: 1, view: 'v24',
    title: 'Coming back',
    text: '<p>Lose signal or close the browser, and your seat stays yours. Open the same link in the same browser, or use <b>Your last table</b> on the home page.</p><p>Meanwhile, the others can let a computer play for you. You can take your seat back from it when you return.</p>',
  },

  /* ════════ Part 2: how mahjong works ════════ */
  {
    id: 'goal', part: 2, view: 'v24',
    title: 'The goal',
    text: 'Now the game itself. You hold 16 tiles, and win with a 17th that completes <b>five sets and one pair</b>. The first person to get there wins the hand. A finished hand might look like this:',
    tiles: '1m 2m 3m | 6m 6m 6m | 3p 4p 5p | 7s 8s 9s | E E E | 2s 2s =Pair',
  },
  {
    id: 'suits', part: 2, view: 'v24',
    title: 'Three suits, 1 to 9',
    text: 'There are four of each tile. Dots and Bamboo you can count, but the 1 Bamboo is a bird. Characters use Chinese numbers, with 萬 underneath.',
    tiles: '1p 2p 3p =Dots | 1s 2s 3s =Bamboo | 1m 2m 3m 4m 5m 6m 7m 8m 9m =Characters, 1 to 9',
  },
  {
    id: 'winds-dragons', part: 2, view: 'v24',
    title: 'Winds and dragons',
    text: 'There are four of each of these too. They have no numbers, so they never make a run. You need three the same. The White Dragon is the empty frame.',
    tiles: 'E S W N =East, South, West, North | R G P =Red, Green, White',
  },
  {
    id: 'sets', part: 2, view: 'v24',
    title: 'What counts as a set',
    text: 'A run of three in one suit, or three the same. Four the same is a <b>kong</b>: it counts as one set, so you draw an extra tile. If you hold all four on your turn, Kong lights up gold.',
    tiles: '4m 5m 6m =Chow | N N N =Pung | 8p 8p 8p 8p =Kong | R R =Pair',
  },
  {
    id: 'turn-order', part: 2, view: 'v24',
    title: 'Who can take what',
    text: '<p>Draw a tile, throw one away, and play moves to the right.</p><ul><li>Anyone can take a discard for a pung, a kong or the win.</li><li>Only the next player can take it for a chow.</li><li>If two people want it, a win comes first, then a pung or kong, then a chow.</li></ul>',
  },
  {
    id: 'read-hand', part: 2, view: 'v24',
    target: ['#my-melds', '@tile:8', '@tile:12', '@tile:17', '@tile:100', '@tile:101', '@tile:103', '@tile:60', '@tile:62'],
    title: 'Reading your hand',
    text: 'Look for tiles that belong together. Two sets are already down. The new 4 Characters joins your 3 and 5: a third set. Three 8 Bamboo make a fourth. The two 7 Dots are your pair.',
  },
  {
    id: 'loose-tile', part: 2, view: 'v24', target: ['@tile:76', '@tile:81', '@tile:32'],
    title: 'Which tile goes?',
    text: 'Three tiles are left. The 2 and 3 Bamboo need just one more to make a run, so keep them. The 9 Characters, 九, has nothing near it. That\'s the one to throw.',
    do: { type: 'discard', tile: 32 },
    hint: '{Tap|Click} the 9 Characters, 九, then press Discard.',
    wrong: 'That tile is doing a job. The 9 Characters, 九, isn\'t.',
  },
  {
    id: 'should-you', part: 2, view: 'v26', play: [['v25', 1000]], target: ['@tile:63', '@tile:60', '@tile:62'],
    title: 'Should you take it?',
    text: 'Wen threw a 7 Dots. You could pung it, but that uses up your pair, and you\'d have to break another set to replace it. You\'d be no closer to winning, so pass.',
    do: { type: 'pass' },
    hint: 'Press Pass and keep your pair.',
    wrong: 'You can, but it gets you no closer. Press Pass.',
  },
  {
    id: 'when-to-take', part: 2, view: 'v27', target: '#my-melds',
    title: 'When to take a tile',
    text: 'Take a tile when it finishes a set you need. It\'s quicker, but that set is fixed and everyone sees it. Win without taking any sets from others, and you score extra for a concealed hand.',
  },
  {
    id: 'ready', part: 2, view: 'v27', target: ['@tile:76', '@tile:81'],
    title: 'One tile away',
    text: 'Four sets, a pair, and a run missing one tile. That\'s called <b>ready</b> (聽). The app won\'t tell you, so work out what you need: here, a 1 Bamboo (the bird) or a 4.',
    tiles: '1s 2s 3s | 2s 3s 4s',
  },
  {
    id: 'safe-tile', part: 2, view: 'v31', play: [['v28', 1000], ['v29', 600], ['v30', 1000]], target: '@tile:131',
    title: 'Not this one',
    text: 'You drew a Green Dragon, which doesn\'t help. It\'s also a perfectly safe tile to throw: the other three are already in the discards, so nobody can use this one.',
    do: { type: 'discard', tile: 131 },
    hint: '{Tap|Click} the Green Dragon, 發, then press Discard.',
    wrong: 'Your hand is ready, so keep it. Throw the Green Dragon.',
  },
  {
    id: 'win', part: 2, view: 'v33', play: [['v32', 1000]], target: ['@tile:85', '@tile:76', '@tile:81'],
    title: 'Is this your tile?',
    text: 'Wen threw a 4 Bamboo. With your 2 and 3, that makes a run, and your hand is complete. In a real game nothing points it out, so stay alert. Press <b>Hu</b>!',
    do: { type: 'ron' },
    hint: 'Press Hu to win.',
    wrong: 'This is the tile you need. Press Hu to win.',
  },
  {
    id: 'you-won', part: 2, view: 'v34', panel: 'result', target: '#result-sheet .row',
    title: 'You won!',
    text: 'Five sets and a pair. The tile with the gold edge is the one that did it. You can win on anyone\'s discard. If you draw the winning tile yourself, Hu lights up red for you.',
  },
  {
    id: 'tai', part: 2, view: 'v34', panel: 'result', target: '#result-sheet h3:nth-of-type(1) + .tai-list',
    title: 'Counting tai',
    text: '<b>Tai</b> are extra points for how you won. You have 2: one for your pung of dragons, and one because Autumn is flower number 3 and your seat, West (西), is the third. Even with 0 tai, a win is a win.',
  },
  {
    id: 'payments', part: 2, view: 'v34', panel: 'result', target: '#result-sheet h3:nth-of-type(2) + .tai-list',
    title: 'Who pays',
    text: 'Only Wen pays, because Wen threw the tile. The price is the base, 3, plus 1 for each tai: 5 points. If you draw the winning tile yourself, all three players pay you.',
  },
  {
    id: 'next-hand', part: 2, view: 'v34', panel: 'result', target: '#result-sheet .sheet-actions',
    title: 'The next hand',
    text: 'Anyone at the table can press Next hand when you\'ve all had a look. View table puts this sheet away so you can see the tiles.',
  },
  {
    id: 'dealer', part: 2, view: 'v34', target: '#seat-top .wind',
    title: 'The dealer',
    text: 'The dealer, here Lin, goes first and has a red marker. They pay or collect 1 extra tai, plus 2 for each hand in a row they keep the deal. They keep it if they win, or if the wall runs out and nobody does.',
  },
  {
    id: 'winds', part: 2, view: 'v34', target: '#me-head .wind',
    title: 'Your own wind',
    text: 'This marker is your wind: 西, West. A pung of it scores 1 tai. So does a pung of any dragon, or of the round\'s wind. Rounds go East, South, West, North, and change once everyone has dealt.',
  },
  {
    id: 'tips', part: 2, view: 'v34',
    title: 'Three good habits',
    text: '<ul><li>Keep pairs and neighbors, like 4-5 or 6-8. They turn into sets.</li><li>Throw lone winds and dragons early, then lone 1s and 9s.</li><li>When someone has three or four sets on the table, throw tiles that are already in the discards.</li></ul>',
  },
  {
    id: 'finish', part: 2, view: 'v34',
    title: 'You\'re ready to play',
    text: '<p>Your first real games will feel quick. That\'s normal, and it soon passes.</p><p>Sit down at a table, send your friends the invite link, and the host presses Deal. Computers fill the empty seats, so you can also practice on your own.</p>',
  },
];
