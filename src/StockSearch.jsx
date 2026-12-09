import { useEffect, useState } from "react";

function normalize(text) {
  return text
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\s.-]+/g, "");
}

function matchScore(query, name) {
  const key = normalize(name);
  if (key === query) return 3;
  if (key.startsWith(query)) return 2;
  return key.includes(query) ? 1 : 0;
}

function suggest(input, field, stocks) {
  const query = normalize(input);
  if (!query) return [];

  return stocks
    .map((stock) => {
      const terms =
        field === "symbol" ? [stock.symbol] : [stock.name, ...stock.aliases];
      return {
        stock,
        score: Math.max(...terms.map((term) => matchScore(query, term))),
      };
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ stock }) => stock);
}

export default function StockSearch({ lookup, selectedSymbol, stocks, commonStocks }) {
  const [field, setField] = useState("name");
  const [input, setInput] = useState("");
  const [showSuggestions, setShowSuggestions] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const byName = field === "name";
  const matches = suggest(input, field, stocks);
  const expanded = showSuggestions && matches.length > 0;
  const activeStock = expanded ? matches[activeIndex] : undefined;

  useEffect(() => {
    if (activeStock) {
      document
        .getElementById(`stock-option-${activeStock.symbol}`)
        ?.scrollIntoView({ block: "nearest" });
    }
  }, [activeStock]);

  function closeSuggestions() {
    setShowSuggestions(false);
    setActiveIndex(-1);
  }

  function select(stock) {
    setInput(stock[field]);
    closeSuggestions();
    lookup({ symbol: stock.symbol });
  }

  function handleKeyDown(event) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Escape" && expanded) {
      event.preventDefault();
      closeSuggestions();
    }
    if (!matches.length || !["ArrowDown", "ArrowUp"].includes(event.key))
      return;
    event.preventDefault();
    setShowSuggestions(true);
    const direction = event.key === "ArrowDown" ? 1 : -1;
    const nextIndex =
      !expanded || activeIndex < 0
        ? direction === 1
          ? 0
          : matches.length - 1
        : (activeIndex + direction + matches.length) % matches.length;
    setActiveIndex(nextIndex);
  }

  return (
    <section className="search panel" aria-labelledby="search-title">
      <h2 id="search-title">查找股票</h2>
      <form
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          const stock = activeStock ?? matches[0];
          if (stock) {
            select(stock);
          } else {
            closeSuggestions();
            lookup({ [field]: input.trim() });
          }
        }}
      >
        <div className="search-modes" role="group" aria-label="查询方式">
          {[
            ["name", "按名称"],
            ["symbol", "按代码"],
          ].map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              aria-pressed={field === mode}
              onClick={() => {
                if (field === mode) return;
                setField(mode);
                setInput("");
                closeSuggestions();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <label htmlFor="stock-query">{byName ? "股票名称" : "股票代码"}</label>
        <div className="search-combobox">
          <input
            id="stock-query"
            name={field}
            type="text"
            role="combobox"
            aria-autocomplete="list"
            aria-expanded={expanded}
            aria-controls={expanded ? "stock-suggestions" : undefined}
            aria-activedescendant={
              activeStock ? `stock-option-${activeStock.symbol}` : undefined
            }
            inputMode={byName ? "text" : "numeric"}
            autoComplete="off"
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              setShowSuggestions(true);
              setActiveIndex(-1);
            }}
            onBlur={closeSuggestions}
            onKeyDown={handleKeyDown}
            placeholder={byName ? "例如 茅台、Moutai" : "例如 600519"}
          />
          {expanded && (
            <ul
              id="stock-suggestions"
              className="stock-suggestions"
              role="listbox"
              aria-label="相关股票"
            >
              {matches.map((stock, index) => (
                <li
                  key={stock.symbol}
                  id={`stock-option-${stock.symbol}`}
                  role="option"
                  aria-selected={index === activeIndex}
                  onPointerDown={(event) => event.preventDefault()}
                  onClick={() => select(stock)}
                >
                  <span>{stock.name}</span>
                  <span>{stock.symbol}</span>
                </li>
              ))}
            </ul>
          )}
          {byName && showSuggestions && input.trim() && !matches.length && (
            <p className="search-empty" role="status">
              暂无本地联想结果，可直接提交查询
            </p>
          )}
        </div>
        <button type="submit" className="submit">
          查询行情 <span aria-hidden="true">→</span>
        </button>
      </form>
      <div className="examples">
        <h3>常用标的 <span>{commonStocks.length} 只</span></h3>
        <div className="stock-index">
          {commonStocks.map((stock) => (
            <button
              type="button"
              key={stock.symbol}
              className="example"
              aria-pressed={selectedSymbol === stock.symbol}
              onClick={() => select(stock)}
            >
              <span>{stock.name}</span>
              <span>{stock.symbol}</span>
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}
