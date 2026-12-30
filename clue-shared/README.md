# clue-shared

`clue`(체크 시트)와 `clue-custom-online`(온라인 게임)이 함께 쓰는 코드.

- `data.ts`: 인물, 무기, 장소 목록
- `icons.tsx`: 항목 아이콘
- `marks.ts`: 표시와 범행 항목 확정 규칙
- `SheetTable.tsx`, `sheet.css`: 체크 시트 표

여기를 고치면 **두 앱을 모두 다시 빌드**해야 한다.

```
npm --prefix clue/resources run build
npm --prefix clue-custom-online/resources run build
```
