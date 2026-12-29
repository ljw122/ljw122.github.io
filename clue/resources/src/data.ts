export interface Item {
  id: string;
  name: string;
  /** 인물 말 색상 */
  color?: string;
}

export interface Category {
  title: string;
  items: Item[];
}

export const CATEGORIES: Category[] = [
  {
    title: '누가?',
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
    items: [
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
  },
];
