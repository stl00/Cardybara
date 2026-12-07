import React from 'react';
import {InputNumber} from 'antd';

// #966: Ant Design's InputNumber renders <input role="spinbutton"> with no inputmode, so phones open the text keyboard.
// Every number field in src/ goes through this wrapper: whole-number fields (precision 0) get the number pad, money and point
// values the decimal pad. Not type="number": that changes value parsing and brings the steppers back.
const NumberInput = React.forwardRef(function NumberInput({precision, inputMode, ...rest}, ref) {
  return <InputNumber ref={ref} precision={precision} inputMode={inputMode || (precision === 0 ? 'numeric' : 'decimal')} {...rest}/>;
});
export default NumberInput;
