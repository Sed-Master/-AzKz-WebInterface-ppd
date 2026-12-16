// Texts, links and media of the public pages (Landing, About us) and of the home page.
// Edit them here; upload only this file to apply changes.
// Inside any text, **double asterisks** make a word bold.
const ORG = {
  name: 'AzKz',
  fullName: 'Armz & Kraftz Corporation',
  motto: 'A rising tide lifts all ships',
  tagline: 'A crafting organization built on a profit-sharing model that focuses on team-based industrial and combat gameplay.',

  // Shown on the home page to people who signed in but have no member role yet.
  about: 'Armz & Kraftz Corporation is a Crafting Organization built on a Profit-Sharing business model. Our primary focus is the acquisition of resources through Mining, Salvaging and Scavenging gameplay to produce crafted items for sale to all players.',
  activities: [
    { title: 'Mining, Salvaging and Scavenging', image: 'img/event-mining.webp', text: 'We gather resources as a team through industrial gameplay.' },
    { title: 'Crafting', image: 'img/event-cargo.webp', text: 'We turn them into crafted items for sale to all players.' },
    { title: 'A place for every player', image: 'img/event-combat.webp', text: 'From solo PvE crafters to PvP squad leaders, we have a place and need for them all.' },
  ],
  // Use an empty list [] to hide "How to join" on the home page.
  joinSteps: [
    'Join our Discord and team up with one of our Crew Captains.',
    'Help them farm rare Wikelo recipe parts for the Org Vault and get paid in AKP.',
    'Once you get your member role, sign in here with Discord.',
  ],

  // Title and description of each rank, shown to members on their home page as "<name> <title>".
  // "match" is checked against the member's top Discord role, ignoring upper/lower case.
  // The first match wins, so "Chief Executive" must stay above "Executive".
  roles: [
    { match: 'chief executive|ceo', title: 'Chief Executive',
      text: 'Management rank that supports and develops the rest of Management, so every crew and Org Event has what it needs.' },
    { match: 'director', title: 'Director',
      text: 'Works with Captains to turn every Member into a Specialist, and reviews Add to Vault deliveries.' },
    { match: 'executive', title: 'Executive',
      text: 'Makes sure Management has what it needs to run daily crews and Org Events, and reviews Add to Vault deliveries.' },
    { match: 'captain', title: 'Captain',
      text: 'Works with Directors to turn Members into Specialists and pays Members in AKP for every item they secure for the Org Vault.' },
    { match: 'elite', title: 'Elite',
      text: 'Over 10,000 AKP: the highest claim priority and access to all Org services.' },
    { match: 'specialist', title: 'Specialist',
      text: '1,000 to 10,000 AKP: the majority of Org services, a higher claim priority and VIP Org Services.' },
    { match: 'contractor|contratist', title: 'Contractor',
      text: 'Holds no AKP and is paid in aUEC only.' },
    { match: 'member', title: 'Member',
      text: 'Holds at least 1 AKP and has access to the basic Org services.' },
  ],

  // Full https:// links. A button stays hidden while its link is empty.
  discordInvite: 'https://discord.gg/aDtBMY8wfj',   // invitation to the Discord server
  spectrumUrl: 'https://robertsspaceindustries.com/en/orgs/AZKZ',     // the org page on Spectrum
  rsiOrgUrl: 'https://robertsspaceindustries.com/spectrum/community/AZKZ',       // the org page on the RSI site (used for Spectrum too if spectrumUrl is empty)

  // Logo: a PNG or WebP, square, transparent background, 512 x 512 px or larger, for example 'img/logo.png'.
  // It appears in the header and next to the big name on the landing page.
  logo: 'img/logo.png',

  // true = every empty media slot shows its name, to help you place the media. Keep false for the public.
  slotHints: false,

  // Media for the shaped slots of the Landing and About us pages. Empty or missing slots stay as a decorative empty shape.
  // Images: 'img/name.webp' (or .png / .jpg). Videos: 'media/name.webm' or '.mp4' (muted, loop). An https:// link also works.
  // Slots: hero-1 hero-2 hero-3 hero-4 hero-5 | pillar-1 pillar-2 pillar-3 | gallery-1 gallery-2 gallery-3 gallery-4 gallery-5
  //        about-hero about-1 about-2 | where-1 where-2 where-3
  // Example:  'hero-1': { src: 'media/hero-1.webm', poster: 'img/hero-1.webp', alt: 'A mining ship at work' },
  media: { 
    'hero-1': { src: 'media/hero-1.jpg', poster: '', alt: 'A mining ship at work' },
    'hero-2': { src: 'media/hero-2.jpg', poster: '', alt: 'A mining ship at work' },
    'hero-3': { src: 'media/hero-3.jpg', poster: '', alt: 'A mining ship at work' },
    'hero-4': { src: 'media/hero-4.jpg', poster: '', alt: 'A mining ship at work' },
    'hero-5': { src: 'media/hero-5.jpg', poster: '', alt: 'A mining ship at work' },
    'pillar-1': { src: 'media/Landing_Gather.jpg', poster: '', alt: 'A mining ship at work' },
    'pillar-2': { src: 'media/Landing_Craft.jpg', poster: '', alt: 'A mining ship at work' },
    'pillar-3': { src: 'media/Landing_Share.jpg', poster: '', alt: 'A mining ship at work' },
    'gallery-1': { src: 'media/gallery-1.jpg', poster: '', alt: 'A mining ship at work' },
    'gallery-2': { src: 'media/gallery-3.jpg', poster: '', alt: 'A mining ship at work' },
    'gallery-3': { src: 'media/gallery-4.jpg', poster: '', alt: 'A mining ship at work' },
    'gallery-4': { src: 'media/gallery-5.jpg', poster: '', alt: 'A mining ship at work' },
    'gallery-5': { src: 'media/gallery-2.jpg', poster: '', alt: 'A mining ship at work' },
    'about-hero': { src: 'media/About_01.jpg', poster: '', alt: 'A mining ship at work' },
    'about-1': { src: 'media/About_03.jpg', poster: '', alt: 'A mining ship at work' },
    'about-2': { src: 'media/About_02.jpg', poster: '', alt: 'A mining ship at work' },
    'where-1': { src: 'media/About_NewBabbage.jpg', poster: '', alt: 'A mining ship at work' },
    'where-2': { src: 'media/About_Levski.jpg', poster: '', alt: 'A mining ship at work' },
    'where-3': { src: 'media/About_Orbituary.jpg', poster: '', alt: 'A mining ship at work' },
  },

  pages: {
    landing: {
      hero: {
        eyebrow: 'Star Citizen crafting organization',
        chips: ['Mining', 'Salvaging', 'Scavenging', 'Crafting'],
        fine: 'Members sign in with the Discord account that holds their AzKz role. New here? Join the server first.',
      },
      what: {
        eyebrow: 'What we do', title: 'Gather, craft and share',
        text: 'Our primary focus is the acquisition of resources to produce crafted items for sale to all players.',
        cards: [
          { title: 'Mining, Salvaging and Scavenging', text: 'We gather resources as a team through industrial gameplay.' },
          { title: 'Crafting', text: 'We turn them into crafted items for sale to all players, including in-game ships for players who did not want a pledged fleet.' },
          { title: 'A place for every player', text: 'From solo PvE crafters to PvP squad leaders, we have a place and need for them all.' },
        ],
      },
      akp: {
        eyebrow: 'Fair play, fair share', title: 'One system for everyone: AKP',
        text: 'Armz & Kraftz Points are our reputation, banking, barter and reward system.',
        cards: [
          { title: 'Earn it', text: 'Contribute to the Org Vault with group loot, self-crafted items or solo-obtained Wikelo Items.' },
          { title: 'Rank up', text: 'Your Member Rank is directly based on the AKP you hold: Contractor, Member, Specialist and Elite.' },
          { title: 'Share the profit', text: 'At the end of each month, when we are profitable, we distribute profits to AKP holders as an aUEC dividend.' },
        ],
        button: 'How AKP works →',
      },
      gallery: { eyebrow: "Life in the 'verse", title: 'Screenshots and clips from our crews' },
      events: { eyebrow: 'Next public events', title: 'Come and fly with us', empty: 'No upcoming public events yet. Follow our Discord for the latest.' },
      join: {
        eyebrow: 'How to join', title: 'Three steps to your first AKP',
        steps: [
          { title: 'Join our Discord', text: 'Our Discord bot and our crews live there.' },
          { title: 'Team up with a Crew Captain', text: 'Help them farm rare Wikelo recipe parts for the Org Vault and get paid in AKP for every item you secure.' },
          { title: 'Sign in here', text: 'Once you have your member role, sign in with Discord.' },
        ],
      },
      cta: { title: 'Ready to join AzKz?', text: 'Sign in if you are already a member, or start from our Discord server.' },
    },

    about: {
      hero: {
        eyebrow: 'What is AzKz', corp: 'Commonly known as AzKz',
        lead: 'A Crafting Organization built on a Profit-Sharing business model that focuses on team based Industrial and Combat gameplay.',
        paragraphs: [
          'As a Crafting Org our primary focus is the acquisition of resources through Mining, Salvaging, and Scavenging gameplay to produce crafted items for sale to all players.',
          'When playing as a group we use our AKP system to ensure all rewards are shared fairly with all our members. Socially our goal is to give everyone their fair share while joining us as we make our own fun in the verse.',
        ],
      },
      who: {
        eyebrow: 'Who is AzKz', title: 'Goal-focused team players',
        rows: [
          { title: 'Fun & fair gameplay', text: 'We value goal focused team players looking for Fun & Fair gameplay. No ships? No problem, we help our members earn in-game ships. Want to remain solo but have access to multiplayer rewards? Our AKP system can help there too.' },
          { title: 'You do not need the biggest ship', text: 'From the solo PvE Crafters to the PvP Squad Leaders we have a place and need for them all. You do not need the biggest ship or the best flight or fight skills to join us, just a love of playing the game for all it has to offer and a dedication to helping us succeed together in the endless ever expanding grind.' },
        ],
      },
      story: {
        eyebrow: 'Why is AzKz', title: 'How we got here',
        items: [
          { tag: 'The beginning', title: 'A small casual group', text: 'We started as a small casual gaming group, realizing Star Citizen needed a support system to get the most out of its gameplay. Not being an official Org seemed to attract players looking to take advantage of our hospitality for their own personal gain.' },
          { tag: 'Citizen-Con 2024', title: 'Crafting is announced', text: 'We decided to officially organize around a group working together to craft in-game ships for players that did not want a pledged fleet, and to make sure everyone in our group had an equal opportunity to their fair share of the rewards.' },
          { tag: 'The name', title: 'Arms & Crafts, then Armz & Kraftz', text: 'We formed a Profit-Sharing Corporation around the mantra "a rising tide lifts all boats", or ships in this case. We named it Arms & Crafts, then changed it to Armz & Kraftz to be cheesy; but we are commonly known simply as AzKz.' },
        ],
      },
      where: {
        eyebrow: 'Where is AzKz', title: 'Headquarters and satellite offices',
        cards: [
          { tag: 'Headquarters', title: 'New Babbage', text: 'On Microtech, in the Stanton System. Where Armz & Kraftz Corporation was founded.' },
          { tag: 'Satellite office', title: 'Levski', text: 'On the Delamar asteroid, in the Glaciem Ring of the Nyx System.' },
          { tag: 'Satellite office', title: 'Orbituary Station', text: 'In orbit around Bloom, in the Pyro System.' },
        ],
      },
      rules: {
        eyebrow: 'The rules', title: 'Three rules, no exceptions',
        items: [
          { title: 'We do not Pirate, Bounty Hunt, or purposely Kill another AzKz Member without consent.', text: 'A loss of trust is a loss of Membership.' },
          { title: 'When in a team we work as a team, we move as a team, and we share as a team.', text: 'Split loot as evenly as possible and use the AKP System whenever applicable.' },
          { title: 'Real life comes first, we are all adults with personal private lives, respect that.', text: 'No derogatory or personal attacks will be tolerated.' },
        ],
      },
      ranks: {
        eyebrow: 'Membership gameplay', title: 'Ranks of AzKz',
        text: 'All members are ranked by their currently held AKP. These ranks and their benefits apply to all members, including management.',
        membership: {
          title: 'AKP Membership Ranks', text: 'Ranked by the AKP you hold.', arrow: 'Gain AKP & benefits',
          items: [
            { name: 'Elite', color: '#a24bff', text: 'Over 10,000 AKP, with the highest claim priority and access to all Org services.' },
            { name: 'Specialist', color: '#ff9f1c', text: '1,000 to 10,000 AKP, gaining the majority of Org services and a higher claim priority.' },
            { name: 'Member', color: '#ffe94d', text: 'Holds at least 1 AKP and is granted access to basic Org services.' },
            { name: 'Contractor', color: '#8a8f98', text: 'Players that hold no AKP and are paid in aUEC only.' },
          ],
        },
        management: {
          title: 'AKP Management Ranks', text: 'Servant leaders who help members earn AKP.', arrow: 'Supports & develops',
          items: [
            { name: 'Captain', color: '#ff3b3b', text: 'Works with Directors to turn Members into Specialists.' },
            { name: 'Director', color: '#4cff2e', text: 'Works with Captains to turn Members into Specialists.' },
            { name: 'Executive', color: '#19b7ff', text: 'Makes sure Management has what it needs to run daily crews and Org Events.' },
            { name: 'Chief Executive', color: '#ffffff', text: 'Supports and develops the rest of Management.' },
          ],
        },
        notes: [
          '**Membership.** Your rank follows the AKP you currently hold, so saving AKP raises it and spending AKP may lower it. You can always build it back up with more item contributions to the Org Vault.',
          "**Management.** Management's goal is to help Members earn AKP. As Servant Leaders, we do not want to be in a position to take from our people, so Management does not take payments or gifts from Member ranks. Management was made to provide opportunities for our people to help them advance with the Org.",
        ],
      },
      akp: {
        eyebrow: 'Points system', title: 'How AKP works',
        what: {
          title: 'What is AKP?',
          items: [
            'AKP, or "Armz & Kraftz Points", is our **Reputation System, Banking System, Barter System and Reward System**.',
            "Its value is **backed by our Org Bank's in-game credits, aUEC**, so new points can only be created for equally valued contributions to our Org Vault. AKP cannot be awarded for favoritism or bought with aUEC, but it can be exchanged for in-game credits from our Org Bank.",
            'Your Org Reputation and "Member Rank" is **directly based on the amount of AKP** you currently hold. Item contributions to the Org earn you AKP and saving your AKP increases your rank. Using your AKP may reduce your rank, but you can always build it back up with more item contributions to the Org Vault.',
            'AKP can be used to **claim crafted or rare items from our Org Vault** or traded with other AzKz Members for "non-Vault" items (things we do not collect). Specialist rank members can also use AKP to request VIP Org Services.',
            'As a Profit-Sharing Org, at the end of each month **we distribute our profits to our AKP Holders** based on their currently held AKP, rewarding everyone with an aUEC dividend when we are profitable.',
          ],
        },
        earn: {
          title: 'How is AKP earned?',
          items: [
            "Whenever we play as a group and a rare item drops or is achieved, **it does not matter who grabs the item**: it all goes to the Org Vault and its value is shared with the current party members. If you want the rare item for yourself you can use your banked AKP to claim it; those with higher AKP have higher claim priority.",
            'For solo gameplay, you earn AKP by contributing to the Org Vault with **self-crafted items or solo-obtained "Wikelo Items"**.',
          ],
        },
        involved: {
          title: 'Ways to get involved',
          items: [
            '**New member.** Join our Discord and team up with one of our **AzKz Crew Captains** to help them farm rare Wikelo recipe parts for our Org Vault. They will pay you in AKP through our Discord bot for every item they secure for the Org.',
            '**Experienced Specialist.** Join our **weekday Specialists Ops** where we run Blueprint Missions and gather resources for the Org Vault. You will earn AKP for every item you craft and contribute using the blueprints and ore we get from these Specialist Ops.',
            '**All members.** Use AKP to buy Event Tickets and join us on Fridays and Saturdays for paid large group Special Events, or smaller squad based Org Challenge nights with prizes from our Org Vault.',
          ],
        },
      },
      faq: {
        eyebrow: 'Questions', title: 'Frequently asked',
        items: [
          { q: 'How do I join?', a: 'Join our Discord and team up with one of our Crew Captains. Once you receive your member role, sign in here with Discord.' },
          { q: 'Can AKP be bought?', a: 'No. AKP cannot be awarded for favoritism or bought with aUEC. New points are only created for equally valued contributions to our Org Vault.' },
          { q: 'Do I need a big ship?', a: 'No. You do not need the biggest ship or the best flight or fight skills. If you have no ships, we help our members earn in-game ships.' },
          { q: 'Can I stay solo?', a: 'Yes. Solo players earn AKP by contributing self-crafted items or solo-obtained Wikelo Items to the Org Vault, and keep access to multiplayer rewards.' },
          { q: 'Why can I not see the member pages?', a: 'The portal is for members. After you receive your member role on Discord, sign in again to see it.' },
        ],
      },
      cta: { title: 'Want to be part of it?', text: 'Join the server, say hello and sign in when you get your role.' },
    },
  },
};
