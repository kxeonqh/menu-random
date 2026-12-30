import type { RouteObject } from "react-router";
import App from "./App";
import Home from "./pages/Home";

// 페이지는 이 배열에만 적는다. main.tsx 가 이 배열로 라우터를 만든다.
export const routes: RouteObject[] = [
  {
    element: <App />,
    children: [{ path: "*", element: <Home /> }],
  },
];
