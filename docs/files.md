# Files

Files (`apps/files`) is what a forge keeps: pictures, documents, notes, sound and video, in folders. It is an app
like any other, installed from the catalog under Manage, and a forge may change its copy or put another in its
place.

## For people

- **Add** files with Upload, or by dropping them on the page: several at once, from a phone or a desktop. They
  land in the folder that is open. A file can be up to 8 MB, and the page says so before it sends anything of one
  that is larger.
- **Look** at a file by pressing it: pictures, text and Markdown, sound and video are shown in the page. A PDF
  opens in a tab of its own, because a browser shows none inside a sandboxed frame. Anything else offers its
  download.
- **Organise**: folders in folders, rename, move, delete. Find a file by its name across every folder. Two files
  in a folder do not share a name: a file added under a taken name becomes `notes (2).md`, and a rename or move
  onto a taken name is refused where it is asked. The page sees to this, not the app, so an agent's moves can
  still make two of a name.
- **Recent files** is a widget for the home screen. Pressing a file there opens it in Files.

| Role | May |
| --- | --- |
| viewer | read and download every file |
| participant | also add files, and rename, move, delete and bring back the ones they added |
| editor, admin | also do that to anybody's file, and make, rename, move and remove folders |

Deleting takes a file out of sight. Whoever deleted it can undo that at once, and whoever may delete a file
brings it back from "Deleted" later. The folder or file that is open is in the address (`at`: a folder's id, or
`file:<id>`), so Back closes a file and then goes up a folder, a reload comes back to it, and a link to it can be
sent. The sort order is kept for the browser tab (`molten.keep`). Nothing frees the space: the
node keeps what it was given.

## For an agent

Files are records, so an agent with the node's tools reads and writes them as whoever it acts for.

- List `File` records: `name`, `folder` (the id of a `Folder`, or `""` for the top), `kind` (the media type),
  `size`, `owner`, and `status` (`Kept` is what people see).
- A small text file (up to 32,000 bytes: notes, Markdown, CSV, JSON) has its whole text in `text`. Listing is
  reading.
- `File.write { name, folder, kind, text }` makes such a file, under an id of the agent's choosing.
  `File.rewrite { text }` changes what one says. `rename`, `move_to { folder }` and `trash` are as for people.
- A larger or binary file has `parts` above 0 and an empty `text`. Its bytes are not for reading through tools.

## A reference to a file

A file is `{ app, file }`: the name of the forge's Files app (`files_<forge id>` for the copy from the catalog)
and the id of the `File` record. Neither changes when the file is renamed or moved. Another app keeps that in its
own records, and its page opens the file for the person with:

```js
molten.navigate({ app: "files_home", at: "file:<id>" });   // or at: "<folder id>"
```

That is the place in the address ([shell.md](shell.md), "A place in an app"). The older
`navigate({ app, with: { file } })`, which Files hears with `molten.onArrive`, still works.

## How the bytes are kept

The node has a type for files (`Blob`, up to 8 MiB, sent with `PUT …/$value`). A browser cannot use it yet: the
gateway passes on no `PUT` and no request longer than 1 MiB. So Files keeps a file's bytes in `Part` records, each
a piece of up to 700,000 bytes as base64 text, made by ordinary moves, and the page puts them together again.
The limit of 8 MiB is the node's own for a file, so that files can move over to `Blob` once the gateway lets
them through. A page watches `File` and never `Part`, whose records are read one at a time.
