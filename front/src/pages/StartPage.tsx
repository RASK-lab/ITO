import { useState } from "react";
import type { FormEvent } from "react";
import {
  DEFAULT_USER_NAME,
  MAX_USER_NAME_LENGTH,
} from "../userName";
type Props = {
  onStart: (name: string) => void;
};

export function StartPage({ onStart }: Props) {
  // 名前の欄は、開くたびに空欄から始める（前に入れた名前を入れておかない。デモで、人が替わるたびに消す手間をなくすため）。
  // 空のまま進むと、名前は「User」になる（userName.ts の DEFAULT_USER_NAME。欄には薄い字で出ている）。
  const [name, setName] = useState("");

  function handleSubmit(event: FormEvent) {
    event.preventDefault();
    // キーボードを閉じてから進む（出したままだと、iPad などで書く画面の位置がずれたまま残る。keyboardScroll.ts）
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
    onStart(name);
  }

  // 机の背景と紙は LetterStage が持つ。ここは、紙の上に出す中身だけ。
  return (
    <>
      <p className="start-letter__catch">一筆にあなたが宿る</p>
      <p className="start-letter__catch">いい「と」を刻もう。</p>
      <div className="start-letter__divider" />
      <p className="start-ito-logo">ITO</p>

      <form className="start-form" onSubmit={handleSubmit}>
        <label htmlFor="user-name" className="start-form__label">
          ユーザーネーム
        </label>
        <input
          id="user-name"
          type="text"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder={DEFAULT_USER_NAME}
          maxLength={MAX_USER_NAME_LENGTH}
          autoComplete="off"
          className="start-form__input"
        />
        <button type="submit" className="start-form__btn">
          手紙を書く
        </button>
      </form>
    </>
  );
}
