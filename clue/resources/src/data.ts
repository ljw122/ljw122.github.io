export interface Item {
  id: string;
  name: string;
  /** 아이콘 이름. 없으면 id를 쓴다. */
  icon?: string;
  /** 인물 말 색상 */
  color?: string;
}

export type Edition = 'new' | 'old';

export const EDITIONS: { id: Edition; name: string }[] = [
  { id: 'new', name: '신버전' },
  { id: 'old', name: '구버전' },
];

export interface Category {
  title: string;
  /** 제목 줄에 공용 열 표시 버튼을 보여준다. */
  hasSharedToggle?: boolean;
  /** 제목 줄에 신버전/구버전 전환 버튼을 보여준다. */
  hasEditions?: boolean;
  items: Item[];
}

/** 표시가 섞이지 않도록 이름이 같은 장소도 버전마다 id가 다르다. */
const PLACES: Record<Edition, Item[]> = {
  new: [
    { id: 'new-livingroom', name: '거실', icon: 'livingroom' },
    { id: 'new-kitchen', name: '주방', icon: 'kitchen' },
    { id: 'new-billiardroom', name: '당구장', icon: 'billiardroom' },
    { id: 'new-conservatory', name: '온실', icon: 'conservatory' },
    { id: 'new-diningroom', name: '식당', icon: 'diningroom' },
    { id: 'new-library', name: '서재', icon: 'study' },
    { id: 'new-office', name: '개인 사무실', icon: 'office' },
    { id: 'new-lobby', name: '로비', icon: 'lobby' },
    { id: 'new-ballroom', name: '연회장', icon: 'ballroom' },
  ],
  old: [
    { id: 'bathroom', name: '욕실' },
    { id: 'study', name: '서재' },
    { id: 'gameroom', name: '게임룸' },
    { id: 'garage', name: '차고' },
    { id: 'bedroom', name: '침실' },
    { id: 'livingroom', name: '거실' },
    { id: 'kitchen', name: '부엌' },
    { id: 'courtyard', name: '마당' },
    { id: 'diningroom', name: '식당' },
  ],
};

export const getCategories = (edition: Edition): Category[] => [
  {
    title: '누가?',
    hasSharedToggle: true,
    items: [
      { id: 'green', name: '그린', color: '#3fae49' },
      { id: 'mustard', name: '머스타드', color: '#e3c53a' },
      { id: 'peacock', name: '피콕', color: '#3346a8' },
      { id: 'plum', name: '플럼', color: '#a04fb5' },
      { id: 'scarlet', name: '스칼렛', color: '#d92b45' },
      { id: 'white', name: '화이트', color: '#ffffff' },
    ],
  },
  {
    title: '무엇으로?',
    items: [
      { id: 'wrench', name: '렌치' },
      { id: 'candlestick', name: '촛대' },
      { id: 'dagger', name: '단검' },
      { id: 'pistol', name: '권총' },
      { id: 'pipe', name: '파이프' },
      { id: 'rope', name: '밧줄' },
    ],
  },
  {
    title: '어디에서?',
    hasEditions: true,
    items: PLACES[edition],
  },
];
