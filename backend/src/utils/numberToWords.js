/**
 * Utility to convert numbers / currency into Indian numbering system words.
 * Handles Crores, Lakhs, Thousands, Hundreds, Rupees, and Paise.
 */

function convertIntegerToWords(n) {
  if (n === 0) return 'Zero';

  const units = [
    '', 'One', 'Two', 'Three', 'Four', 'Five', 'Six', 'Seven', 'Eight', 'Nine', 'Ten',
    'Eleven', 'Twelve', 'Thirteen', 'Fourteen', 'Fifteen', 'Sixteen', 'Seventeen', 'Eighteen', 'Nineteen'
  ];
  const tens = ['', '', 'Twenty', 'Thirty', 'Forty', 'Fifty', 'Sixty', 'Seventy', 'Eighty', 'Ninety'];

  function twoDigits(num) {
    if (num === 0) return '';
    if (num < 20) return units[num];
    const t = Math.floor(num / 10);
    const u = num % 10;
    return tens[t] + (u !== 0 ? ' ' + units[u] : '');
  }

  function threeDigits(num) {
    const h = Math.floor(num / 100);
    const rest = num % 100;
    let res = '';
    if (h > 0) {
      res += units[h] + ' Hundred';
      if (rest > 0) res += ' ';
    }
    if (rest > 0) {
      res += twoDigits(rest);
    }
    return res;
  }

  let crore = Math.floor(n / 10000000);
  let remainder = n % 10000000;
  let lakh = Math.floor(remainder / 100000);
  remainder = remainder % 100000;
  let thousand = Math.floor(remainder / 1000);
  remainder = remainder % 1000;
  let hundredAndBelow = remainder;

  let parts = [];
  if (crore > 0) {
    parts.push((crore < 100 ? twoDigits(crore) : convertIntegerToWords(crore)) + ' Crore');
  }
  if (lakh > 0) {
    parts.push(twoDigits(lakh) + ' Lakh');
  }
  if (thousand > 0) {
    parts.push(twoDigits(thousand) + ' Thousand');
  }
  if (hundredAndBelow > 0) {
    parts.push(threeDigits(hundredAndBelow));
  }

  return parts.join(' ');
}

export function amountToIndianWords(val) {
  if (val === null || val === undefined || isNaN(val)) return '';
  const num = Number(val);
  const isNegative = num < 0;
  const absNum = Math.abs(num);

  const integerPart = Math.floor(absNum);
  const decimalPart = Math.round((absNum - integerPart) * 100);

  if (integerPart === 0 && decimalPart === 0) {
    return 'Zero Rupees Only';
  }

  let words = '';
  if (integerPart > 0) {
    words = convertIntegerToWords(integerPart) + (integerPart === 1 ? ' Rupee' : ' Rupees');
  }

  if (decimalPart > 0) {
    const paiseWords = convertIntegerToWords(decimalPart);
    if (words) {
      words += ' and ' + paiseWords + ' Paise';
    } else {
      words = paiseWords + ' Paise';
    }
  }

  words += ' Only';
  return (isNegative ? 'Minus ' : '') + words;
}

export default amountToIndianWords;
