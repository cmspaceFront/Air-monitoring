/** CSS Modules (*.module.css): css-loader отдаёт карту «имя класса → хэш» */
declare module '*.module.css' {
  const classes: Record<string, string>;
  export default classes;
}
