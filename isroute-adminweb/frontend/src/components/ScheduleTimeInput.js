import React, { useEffect, useRef } from 'react';

export default function ScheduleTimeInput({ value, onCommit, ...inputProps }) {
  const inputRef = useRef(null);
  const initialValue = useRef(value);
  const valueOnFocus = useRef(value);

  useEffect(() => {
    const input = inputRef.current;
    if (input !== input.ownerDocument.activeElement) input.value = value;
  }, [value]);

  return (
    <input
      {...inputProps}
      ref={inputRef}
      type="time"
      step={60}
      defaultValue={initialValue.current}
      onFocus={({ currentTarget }) => { valueOnFocus.current = currentTarget.value; }}
      onBlur={({ currentTarget }) => {
        const draft = currentTarget.value;
        // Keep the native control's multipart edit intact until the user leaves it.
        if (draft && currentTarget.validity.valid && draft !== valueOnFocus.current) {
          if (draft !== value) onCommit(draft);
        } else {
          currentTarget.value = value;
        }
      }}
      onKeyDown={event => {
        if (event.key !== 'Enter') return;
        event.preventDefault();
        event.currentTarget.blur();
      }}
    />
  );
}
