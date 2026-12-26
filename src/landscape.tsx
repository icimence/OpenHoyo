import { useId } from "react";
import "./landscape.css";

// 同一组雪岭用于首页和首次启动。只用主题色绘制，离线也能展示。
export function Landscape() {
  const id = useId();
  const ref = (part: string) => `url(#${id}-${part})`;
  return (
    <svg aria-hidden className="fd-sky" viewBox="0 0 920 200" preserveAspectRatio="xMaxYMid slice">
      <defs>
        <linearGradient id={id + "-sky"} x2="0" y2="1">
          <stop stopColor="var(--sky)" />
          <stop offset=".8" stopColor="var(--haze)" />
        </linearGradient>
        <linearGradient id={id + "-veil"}>
          <stop stopColor="var(--mist)" />
          <stop offset=".32" stopColor="var(--mist)" stopOpacity=".95" />
          <stop offset=".75" stopColor="var(--mist)" stopOpacity="0" />
        </linearGradient>
        <linearGradient id={id + "-rock"} x2=".1" y2="1">
          <stop stopColor="var(--ridge)" />
          <stop offset="1" stopColor="var(--deep)" />
        </linearGradient>
        <radialGradient id={id + "-glow"}>
          <stop stopColor="#fffce9" stopOpacity=".9" />
          <stop offset="1" stopColor="#fff7de" stopOpacity="0" />
        </radialGradient>
        <path
          id={id + "-fir"}
          d="M0 0L-3 9 -1.5 8 -5 16 -2 15 -7 24 -3.5 23 -8 31 8 31 3 22 6 23 2 15 4 16 1.5 8 3 9Z"
        />
        <path id={id + "-star"} d="M0-7Q.6-.7 5.5 0Q.6.7 0 7Q-.6.7-5.5 0Q-.6-.7 0-7Z" />
        <g id={id + "-spire"}>
          <path d="M-6 0V-32L-9-36H-6L-4-43H4L6-36H9L6-32V0Z" />
          <path d="M-7-43L-3-47 0-73 3-47 7-43Z" />
          <path fill="var(--snow)" d="M-6-32H-4V0H-6ZM-6-43L-2-48 0-67V-43Z" />
          <path fill="#fff2cb" d="M-1-29L0-32 1-29V-21H-1Z" />
        </g>
      </defs>
      <path fill={ref("sky")} d="M0 0H920V200H0Z" />
      <circle cx="690" cy="85" r="115" fill={ref("glow")} opacity=".45" />
      <circle cx="690" cy="85" r="48" fill="#fffbef" opacity=".86" />
      <g fill="none" stroke="white" strokeWidth=".7" opacity=".55">
        <circle cx="690" cy="85" r="54" strokeDasharray="125 10 9 16" />
        <path d="M421 82Q542-1 744 26T958 5M494 63Q671-11 889 48" opacity=".65" />
      </g>
      <g fill="#fff">
        {[
          [487, 51, 0.7],
          [562, 25, 1],
          [635, 54, 0.48],
          [758, 35, 0.85],
          [848, 22, 1.2],
          [894, 69, 0.65],
          [801, 67, 0.4],
          [596, 85, 0.4],
        ].map(([x, y, s]) => (
          <use key={x} href={"#" + id + "-star"} transform={`translate(${x} ${y}) scale(${s})`} />
        ))}
        {Array.from({ length: 36 }, (_, i) => (
          <circle
            key={i}
            cx={438 + i * 13.5}
            cy={11 + (91 * ((i * 37) % 47)) / 47}
            r={0.5 + (i % 4) * 0.21}
            opacity=".78"
          />
        ))}
      </g>
      <g fill="var(--snow)" opacity=".54">
        <path d="M329 88Q387 86 427 71T492 77Q523 72 575 85L452 85Z" />
        <path d="M598 97Q679 87 740 89Q806 63 862 74T949 50L931 95Z" />
        <path d="M759 52Q804 50 863 38L910 40Q847 50 759 52Z" />
      </g>
      <path
        fill="var(--far)"
        d="M163 184L326 127 381 146 444 101 472 112 520 91 541 100 556 89 612 124 643 101 654 110 681 93 726 125 823 87 841 94 900 46 920 59V200H0Z"
      />
      <path
        fill="var(--snow)"
        d="M414 122L444 101 472 112 520 91 541 100 556 89 612 124 556 98 568 113 536 107 513 98 483 115 502 102 476 119 444 107ZM625 119L643 101 654 110 681 93 713 117 681 100 667 116 654 113 645 108ZM841 94L900 46 920 59V74L898 57 881 81 884 70Z"
      />
      <path
        fill="var(--ridge)"
        d="M60 200L282 121 360 140 428 94 466 117 498 110 552 128 589 103 608 121 622 112 674 149 702 140 744 157 845 92 884 108 920 86V200Z"
      />
      <path
        fill="var(--snow)"
        opacity=".88"
        d="M390 119L428 94 466 117 498 110 522 119 495 116 468 124 449 117 428 101 437 117 417 108ZM554 134L589 103 608 121 622 112 664 143 625 121 620 130 610 124 597 125 590 110ZM797 125L845 92 884 108 920 86V109L889 117 867 109 846 103 830 120 831 110Z"
      />
      <g fill="var(--castle)" opacity=".97">
        <path d="M691 152L709 146V130H728V122H742V116H759V92H772V117H789V130H813V164H691Z" />
        <use href={"#" + id + "-spire"} transform="translate(723 142) scale(.51)" />
        <use href={"#" + id + "-spire"} transform="translate(743 135) scale(.85)" />
        <use href={"#" + id + "-spire"} transform="translate(766 117) scale(1.18)" />
        <use href={"#" + id + "-spire"} transform="translate(780 133) scale(.88)" />
        <use href={"#" + id + "-spire"} transform="translate(802 138) scale(.67)" />
        <path d="M735 122L755 96 775 122ZM773 132L791 110 810 132Z" />
        <path d="M741 124L755 100 755 123H750V136H741ZM780 131L791 114 791 136Z" fill="var(--snow)" opacity=".8" />
        <path stroke="#ffe4b1" strokeWidth="2" strokeDasharray="2 5" d="M712 134H740M754 125H785M784 138H808" />
      </g>
      <path
        fill={ref("rock")}
        d="M434 192L531 162 598 169 662 152 697 149 721 137 752 138 776 128 804 139 845 130 888 133 920 112V200H424Z"
      />
      <path
        fill="var(--snow)"
        opacity=".82"
        d="M458 190L531 162 598 169 662 152 697 149 721 137 752 138 776 128 804 139 845 130 888 133 920 112V123L894 140 854 136 819 144 801 147 774 134 744 145 717 143 684 159 648 160 614 178 559 181Z"
      />
      <path d="M0 171Q234 101 481 154Q555 167 662 184Q741 197 920 143V200H0Z" fill="var(--snow)" opacity=".94" />
      <path
        fill="var(--deep)"
        d="M364 200L474 163 531 175 585 183 660 200ZM684 200L800 172 862 163 920 132V200Z"
      />
      <g fill="var(--deep)">
        {Array.from({ length: 35 }, (_, i) => {
          const scale = 0.5 + ((i * 31) % 13) / 17 + i / 35;
          return (
            <use
              key={i}
              href={"#" + id + "-fir"}
              transform={`translate(${712 + i * 6.2} ${201 - i * 1.56 - scale * 25}) scale(${scale})`}
            />
          );
        })}
        {Array.from({ length: 18 }, (_, i) => (
          <use
            key={i}
            href={"#" + id + "-fir"}
            transform={`translate(${442 + i * 7.3} ${124 + i * 2.35 + ((i * 53) % 15)}) scale(${1.9 - i / 14})`}
          />
        ))}
      </g>
      <path fill={ref("veil")} d="M0 0H920V200H0Z" />
    </svg>
  );
}
