# Files

Files (`apps/files`) is what a forge keeps: pictures, documents, notes, sound and video, in folders. It is an app
like any other, installed from the catalog under Manage, and a forge may change its copy or put another in its
place.

## For people

- **Add** files with Upload, or by dropping them on the page: several at once, from a phone or a desktop. They
  land in the folder that is open, three on their way at a time, each with how far it is. A file can be up to
  8 MiB (8,388,608 bytes, which is 8.38 MB as sizes are shown), and the page says so before it sends anything of
  one that is larger. A file that could not be sent says so and goes at another try. Nothing of it is kept until
  all of it is, so a try that failed leaves no file behind, seen or unseen.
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
- A larger or binary file has an empty `text` and its bytes in `bytes`, which a record shows as `{ hash, size }`:
  the SHA-256 and the count of what the node keeps. `size` beside it is what whoever sent the file said. A program
  with a token reads the bytes with `GET …/tdata/File('<id>')/$value` and adds a file by asking for an address
  (`POST` on that path with `{ "input": { name, folder, kind, size } }`) and sending the bytes there with `PUT`
  and the headers it was given. The node's tools for agents send and read no bytes.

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

`File.bytes` is a `Blob`: a file that the node keeps for the record, up to 8 MiB. The bytes come with the move
that makes the File (`add`), so a file is there whole or it is not there. The page cannot reach the node from its
frame, and has the shell send and read them ([shell.md](shell.md), "Files"): `molten.upload("File", id, file,
{ input: { name, folder, kind, size }, onProgress })` and `molten.file("File", id, { type })`, which answers with
a Blob that the page shows from an address of its own making or hands to `molten.save`. The node keeps no media
type, so `kind` is the record's to say. Who may add a file is who may make `add`, and everybody who reads the
record reads its bytes.

A small text file is not sent that way: `write` keeps it in `text`, where an agent reads it by listing.

Files were once kept in `Part` records, pieces of base64 text made by `begin`, `Part.put` and `finish`, when the
gateway passed on no file. The page makes none any more and still reads a file that has `parts` above 0. The
record type and those moves stay in the app, because a record type cannot be taken out of one.
